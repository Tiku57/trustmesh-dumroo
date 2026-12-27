import type { PoolClient } from 'pg';
import type {
  AuditorComparison,
  PlanType,
  RegionBreakdown,
  SalesReportArtifact,
} from '../../shared/types.js';
import { formatCents } from '../../shared/ledgerFixture.js';

interface SqlRegionRow {
  region: string;
  order_count: string;
  gross_cents: string;
  refund_cents: string;
  net_cents: string;
}

interface SqlMembershipRow {
  order_id: string;
  is_valid: boolean;
}

/**
 * Independent Auditor implementation:
 * Recomputes valid membership, exclusions, gross/refund/net totals, and region breakdown
 * directly in PostgreSQL SQL from the immutable `run_ledger_rows` table, never reusing
 * the Analyst's TypeScript aggregation code.
 */
export async function verifyReportViaIndependentSql(
  client: PoolClient,
  runId: string,
  planType: PlanType,
  observedReport: SalesReportArtifact
): Promise<AuditorComparison> {
  // 1. SQL-computed membership & exclusions using window functions + validation rules
  const membershipRes = await client.query<SqlMembershipRow>(
    `
    WITH base AS (
      SELECT
        row_index,
        order_id,
        region,
        quantity,
        unit_price_cents,
        refund_cents,
        (
          COALESCE(TRIM(order_id), '') <> ''
          AND region IN ('North', 'South', 'East', 'West')
          AND quantity >= 1
          AND unit_price_cents >= 1
          AND refund_cents >= 0
          AND refund_cents <= (quantity * unit_price_cents)
        ) AS fields_valid
      FROM run_ledger_rows
      WHERE run_id = $1
    ),
    dedup AS (
      SELECT
        row_index,
        order_id,
        fields_valid,
        CASE
          WHEN fields_valid THEN ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY row_index ASC)
          ELSE NULL
        END AS valid_occurrence
      FROM base
    )
    SELECT
      order_id,
      (fields_valid AND valid_occurrence = 1) AS is_valid
    FROM dedup
    ORDER BY row_index ASC
    `,
    [runId]
  );

  const expectedValidOrderIds: string[] = [];
  const expectedExcludedOrderIds: string[] = [];
  for (const r of membershipRes.rows) {
    if (r.is_valid) {
      expectedValidOrderIds.push(r.order_id);
    } else {
      expectedExcludedOrderIds.push(r.order_id);
    }
  }

  // 2. SQL-computed region aggregation
  const regionRes = await client.query<SqlRegionRow>(
    `
    WITH base AS (
      SELECT
        row_index,
        order_id,
        region,
        quantity,
        unit_price_cents,
        refund_cents,
        (
          COALESCE(TRIM(order_id), '') <> ''
          AND region IN ('North', 'South', 'East', 'West')
          AND quantity >= 1
          AND unit_price_cents >= 1
          AND refund_cents >= 0
          AND refund_cents <= (quantity * unit_price_cents)
        ) AS fields_valid
      FROM run_ledger_rows
      WHERE run_id = $1
    ),
    valid_rows AS (
      SELECT *
      FROM (
        SELECT
          *,
          ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY row_index ASC) AS rn
        FROM base
        WHERE fields_valid
      ) t
      WHERE rn = 1
    )
    SELECT
      region,
      COUNT(*)::text AS order_count,
      COALESCE(SUM(quantity * unit_price_cents), 0)::text AS gross_cents,
      COALESCE(SUM(refund_cents), 0)::text AS refund_cents,
      COALESCE(SUM(quantity * unit_price_cents - refund_cents), 0)::text AS net_cents
    FROM valid_rows
    GROUP BY region
    ORDER BY SUM(quantity * unit_price_cents - refund_cents) DESC, region ASC
    `,
    [runId]
  );

  const byRegion: RegionBreakdown[] = regionRes.rows.map((r) => {
    const grossCents = Number(r.gross_cents);
    const refundCents = Number(r.refund_cents);
    const netCents = Number(r.net_cents);
    return {
      region: r.region,
      orderCount: Number(r.order_count),
      grossCents,
      refundCents,
      netCents,
      refundRatePct: grossCents > 0 ? Number(((refundCents / grossCents) * 100).toFixed(2)) : 0,
    };
  });

  const expectedGrossCents = byRegion.reduce((acc, r) => acc + r.grossCents, 0);
  const expectedRefundsCents = byRegion.reduce((acc, r) => acc + r.refundCents, 0);
  const expectedNetCents = byRegion.reduce((acc, r) => acc + r.netCents, 0);
  const expectedTopRegion = byRegion[0]?.region ?? 'None';

  const byRefundDesc = [...byRegion].sort((a, b) => {
    if (b.refundCents !== a.refundCents) return b.refundCents - a.refundCents;
    return a.region.localeCompare(b.region);
  });
  const expectedHighestRefundRegion = byRefundDesc[0]?.region ?? 'None';

  const mismatches: string[] = [];

  if (observedReport.netRevenueCents !== expectedNetCents) {
    mismatches.push(
      `Net revenue mismatch: observed ${formatCents(observedReport.netRevenueCents)} (${observedReport.netRevenueCents} cents) vs SQL expected ${formatCents(expectedNetCents)} (${expectedNetCents} cents).`
    );
  }
  if (observedReport.grossRevenueCents !== expectedGrossCents) {
    mismatches.push(
      `Gross revenue mismatch: observed ${formatCents(observedReport.grossRevenueCents)} vs SQL expected ${formatCents(expectedGrossCents)}.`
    );
  }
  if (observedReport.totalRefundsCents !== expectedRefundsCents) {
    mismatches.push(
      `Total refunds mismatch: observed ${formatCents(observedReport.totalRefundsCents)} vs SQL expected ${formatCents(expectedRefundsCents)}.`
    );
  }
  if (observedReport.topRegion !== expectedTopRegion) {
    mismatches.push(
      `Top region mismatch: observed "${observedReport.topRegion}" vs SQL expected "${expectedTopRegion}".`
    );
  }
  if (observedReport.highestRefundRegion !== expectedHighestRefundRegion) {
    mismatches.push(
      `Highest refund region mismatch: observed "${observedReport.highestRefundRegion}" vs SQL expected "${expectedHighestRefundRegion}".`
    );
  }

  const obsValidSorted = [...observedReport.validOrderIds].sort().join(',');
  const expValidSorted = [...expectedValidOrderIds].sort().join(',');
  if (obsValidSorted !== expValidSorted) {
    mismatches.push(
      `Valid order membership mismatch: observed [${obsValidSorted}] vs SQL expected [${expValidSorted}].`
    );
  }

  if (observedReport.excludedRowCount !== expectedExcludedOrderIds.length) {
    mismatches.push(
      `Excluded row count mismatch: observed ${observedReport.excludedRowCount} vs SQL expected ${expectedExcludedOrderIds.length}.`
    );
  }

  const obsRegionMap = new Map(observedReport.byRegion.map((r) => [r.region, r]));
  for (const expR of byRegion) {
    const obsR = obsRegionMap.get(expR.region);
    if (!obsR) {
      mismatches.push(`Missing region "${expR.region}" in analyst breakdown.`);
      continue;
    }
    if (obsR.netCents !== expR.netCents || obsR.orderCount !== expR.orderCount) {
      mismatches.push(
        `Region "${expR.region}" mismatch: observed net ${formatCents(obsR.netCents)} (${obsR.orderCount} orders) vs SQL expected ${formatCents(expR.netCents)} (${expR.orderCount} orders).`
      );
    }
  }

  return {
    passed: mismatches.length === 0,
    method: 'Independent PostgreSQL SQL CTE aggregation over immutable run_ledger_rows',
    observedNetRevenueCents: observedReport.netRevenueCents,
    expectedNetRevenueCents: expectedNetCents,
    observedTopRegion: observedReport.topRegion,
    expectedTopRegion,
    mismatches,
    expectedReport: {
      planType,
      validOrderIds: expectedValidOrderIds,
      excludedOrderIds: expectedExcludedOrderIds,
      validRowCount: expectedValidOrderIds.length,
      excludedRowCount: expectedExcludedOrderIds.length,
      grossRevenueCents: expectedGrossCents,
      totalRefundsCents: expectedRefundsCents,
      netRevenueCents: expectedNetCents,
      topRegion: expectedTopRegion,
      highestRefundRegion: expectedHighestRefundRegion,
      byRegion,
    },
  };
}
