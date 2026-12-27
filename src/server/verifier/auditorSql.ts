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
  refund_rate_pct: string;
}

interface SqlMembershipRow {
  order_id: string;
  is_valid: boolean;
}

/**
 * Pure, explicitly defined integer-cent percentage rounding helper (2 decimal places).
 * Used for consistency checks and unit tests; PostgreSQL SQL computes its own independent ROUND().
 */
export function computeRefundRatePct(refundCents: number, grossCents: number): number {
  if (grossCents <= 0) return 0;
  return Math.round((refundCents * 10000) / grossCents) / 100;
}

/**
 * Pure reconciliation function comparing EVERY displayed metric of an Analyst report
 * against the independently computed expected report (extracted for direct unit testing).
 */
export function reconcileReportAgainstExpected(
  observedReport: SalesReportArtifact,
  expectedReport: AuditorComparison['expectedReport']
): string[] {
  const mismatches: string[] = [];

  // 1. Metric plan agreement
  if (observedReport.planType !== expectedReport.planType) {
    mismatches.push(
      `Metric plan mismatch: observed "${observedReport.planType}" vs expected "${expectedReport.planType}".`
    );
  }

  // 2. Overall financial totals (integer cents)
  if (observedReport.netRevenueCents !== expectedReport.netRevenueCents) {
    mismatches.push(
      `Net revenue mismatch: observed ${formatCents(observedReport.netRevenueCents)} (${observedReport.netRevenueCents} cents) vs SQL expected ${formatCents(expectedReport.netRevenueCents)} (${expectedReport.netRevenueCents} cents).`
    );
  }
  if (observedReport.grossRevenueCents !== expectedReport.grossRevenueCents) {
    mismatches.push(
      `Gross revenue mismatch: observed ${formatCents(observedReport.grossRevenueCents)} (${observedReport.grossRevenueCents} cents) vs SQL expected ${formatCents(expectedReport.grossRevenueCents)} (${expectedReport.grossRevenueCents} cents).`
    );
  }
  if (observedReport.totalRefundsCents !== expectedReport.totalRefundsCents) {
    mismatches.push(
      `Total refunds mismatch: observed ${formatCents(observedReport.totalRefundsCents)} (${observedReport.totalRefundsCents} cents) vs SQL expected ${formatCents(expectedReport.totalRefundsCents)} (${expectedReport.totalRefundsCents} cents).`
    );
  }

  // 3. Top revenue region & highest refund region
  if (observedReport.topRegion !== expectedReport.topRegion) {
    mismatches.push(
      `Top revenue region mismatch: observed "${observedReport.topRegion}" vs SQL expected "${expectedReport.topRegion}".`
    );
  }
  if (observedReport.highestRefundRegion !== expectedReport.highestRefundRegion) {
    mismatches.push(
      `Highest refund region mismatch: observed "${observedReport.highestRefundRegion}" vs SQL expected "${expectedReport.highestRefundRegion}".`
    );
  }

  // 4. Overall reported row counts
  if (observedReport.validRowCount !== expectedReport.validRowCount) {
    mismatches.push(
      `Valid row count mismatch: observed ${observedReport.validRowCount} vs SQL expected ${expectedReport.validRowCount}.`
    );
  }
  if (observedReport.excludedRowCount !== expectedReport.excludedRowCount) {
    mismatches.push(
      `Excluded row count mismatch: observed ${observedReport.excludedRowCount} vs SQL expected ${expectedReport.excludedRowCount}.`
    );
  }

  // 5. Exact valid and excluded input membership
  const obsValidSorted = [...observedReport.validOrderIds].sort().join(',');
  const expValidSorted = [...expectedReport.validOrderIds].sort().join(',');
  if (obsValidSorted !== expValidSorted) {
    mismatches.push(
      `Valid order membership mismatch: observed [${obsValidSorted}] vs SQL expected [${expValidSorted}].`
    );
  }

  const obsExcludedSorted = [...observedReport.excludedOrderIds].sort().join(',');
  const expExcludedSorted = [...expectedReport.excludedOrderIds].sort().join(',');
  if (obsExcludedSorted !== expExcludedSorted) {
    mismatches.push(
      `Excluded order membership mismatch: observed [${obsExcludedSorted}] vs SQL expected [${expExcludedSorted}].`
    );
  }

  // 6. Exact expected region membership (missing, unexpected/extra, or duplicate regions)
  const obsRegionMap = new Map<string, RegionBreakdown>();
  for (const r of observedReport.byRegion) {
    if (obsRegionMap.has(r.region)) {
      mismatches.push(`Duplicate region "${r.region}" reported in analyst regional breakdown.`);
    } else {
      obsRegionMap.set(r.region, r);
    }
  }

  const expRegionSet = new Set(expectedReport.byRegion.map((r) => r.region));
  for (const obsRegion of obsRegionMap.keys()) {
    if (!expRegionSet.has(obsRegion)) {
      mismatches.push(`Unexpected extra region "${obsRegion}" in analyst regional breakdown.`);
    }
  }

  // 7. Full per-region field reconciliation: orderCount, grossCents, refundCents, netCents, refundRatePct
  for (const expR of expectedReport.byRegion) {
    const obsR = obsRegionMap.get(expR.region);
    if (!obsR) {
      mismatches.push(`Missing expected region "${expR.region}" in analyst regional breakdown.`);
      continue;
    }

    if (obsR.orderCount !== expR.orderCount) {
      mismatches.push(
        `Region "${expR.region}" valid order count mismatch: observed ${obsR.orderCount} vs SQL expected ${expR.orderCount}.`
      );
    }
    if (obsR.grossCents !== expR.grossCents) {
      mismatches.push(
        `Region "${expR.region}" gross revenue mismatch: observed ${formatCents(obsR.grossCents)} vs SQL expected ${formatCents(expR.grossCents)}.`
      );
    }
    if (obsR.refundCents !== expR.refundCents) {
      mismatches.push(
        `Region "${expR.region}" refund total mismatch: observed ${formatCents(obsR.refundCents)} vs SQL expected ${formatCents(expR.refundCents)}.`
      );
    }
    if (obsR.netCents !== expR.netCents) {
      mismatches.push(
        `Region "${expR.region}" net revenue mismatch: observed ${formatCents(obsR.netCents)} vs SQL expected ${formatCents(expR.netCents)}.`
      );
    }
    if (Math.abs(obsR.refundRatePct - expR.refundRatePct) > 0.0001) {
      mismatches.push(
        `Region "${expR.region}" refund rate mismatch: observed ${obsR.refundRatePct}% vs SQL expected ${expR.refundRatePct}%.`
      );
    }
  }

  return mismatches;
}

/**
 * Independent Auditor implementation:
 * Recomputes valid/excluded membership, gross/refund/net totals, refund percentages,
 * and region breakdown directly in PostgreSQL SQL from the immutable `run_ledger_rows`
 * table, never reusing the Analyst's TypeScript aggregation code.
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

  // 2. SQL-computed region aggregation including SQL-computed refund_rate_pct (ROUND to 2 decimals)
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
      COALESCE(SUM(quantity * unit_price_cents - refund_cents), 0)::text AS net_cents,
      CASE
        WHEN COALESCE(SUM(quantity * unit_price_cents), 0) > 0
          THEN ROUND((COALESCE(SUM(refund_cents), 0)::numeric * 100.0) / SUM(quantity * unit_price_cents)::numeric, 2)::text
        ELSE '0'
      END AS refund_rate_pct
    FROM valid_rows
    GROUP BY region
    ORDER BY SUM(quantity * unit_price_cents - refund_cents) DESC, region ASC
    `,
    [runId]
  );

  const byRegion: RegionBreakdown[] = regionRes.rows.map((r) => ({
    region: r.region,
    orderCount: Number(r.order_count),
    grossCents: Number(r.gross_cents),
    refundCents: Number(r.refund_cents),
    netCents: Number(r.net_cents),
    refundRatePct: Number(r.refund_rate_pct),
  }));

  const expectedGrossCents = byRegion.reduce((acc, r) => acc + r.grossCents, 0);
  const expectedRefundsCents = byRegion.reduce((acc, r) => acc + r.refundCents, 0);
  const expectedNetCents = byRegion.reduce((acc, r) => acc + r.netCents, 0);
  const expectedTopRegion = byRegion[0]?.region ?? 'None';

  const byRefundDesc = [...byRegion].sort((a, b) => {
    if (b.refundCents !== a.refundCents) return b.refundCents - a.refundCents;
    return a.region.localeCompare(b.region);
  });
  const expectedHighestRefundRegion = byRefundDesc[0]?.region ?? 'None';

  const expectedReport: AuditorComparison['expectedReport'] = {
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
  };

  const mismatches = reconcileReportAgainstExpected(observedReport, expectedReport);

  return {
    passed: mismatches.length === 0,
    method: 'Independent PostgreSQL SQL CTE aggregation over immutable run_ledger_rows (all totals, counts, memberships, and regional metrics)',
    observedNetRevenueCents: observedReport.netRevenueCents,
    expectedNetRevenueCents: expectedNetCents,
    observedTopRegion: observedReport.topRegion,
    expectedTopRegion,
    mismatches,
    expectedReport,
  };
}
