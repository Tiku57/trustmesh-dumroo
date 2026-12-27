import {
  validateRawLedger,
  type ExcludedLedgerRow,
  type RawLedgerRow,
  type ValidLedgerRow,
} from '../../shared/ledgerFixture.js';
import { POLICY } from '../../shared/policy.js';
import type {
  GoalSelectionMode,
  PlanType,
  RegionBreakdown,
  ReportPlan,
  SalesReportArtifact,
} from '../../shared/types.js';
import {
  deterministicNarrativeFromReport,
  draftOptionalQualitativeCommentary,
  planBusinessGoal,
} from '../planner/llm.js';
import { computeRefundRatePct } from '../verifier/auditorSql.js';

export interface StewardOutput {
  plan: ReportPlan;
  validRows: ValidLedgerRow[];
  excludedRows: ExcludedLedgerRow[];
}

/**
 * Steward Agent runtime:
 * - Interprets the short synthetic business goal into a validated structured plan
 *   (live Gemini/OpenAI if configured, or explicit deterministic intent parser/fallback)
 * - Validates raw sales ledger rows, records exclusions, and normalizes the clean artifact
 */
export async function runStewardAgent(params: {
  rawRows: readonly RawLedgerRow[];
  goalText: string;
  requestedGoalSelection?: GoalSelectionMode;
  signal?: AbortSignal;
}): Promise<StewardOutput> {
  const plan = await planBusinessGoal(
    params.goalText,
    params.requestedGoalSelection ?? 'auto',
    params.signal
  );
  if (params.signal?.aborted) {
    throw new Error('RUN_CANCELLED');
  }

  const { validRows, excludedRows } = validateRawLedger(params.rawRows);
  return { plan, validRows, excludedRows };
}

/**
 * Analyst Agent runtime:
 * - Aggregates valid ledger rows using pure TypeScript integer-cent arithmetic
 *   (independent of Auditor's PostgreSQL SQL implementation)
 * - Always renders the verified numeric summary deterministically from structured figures
 * - Optionally drafts consistency-checked qualitative AI commentary when a server key exists
 */
export async function runAnalystAgent(params: {
  agentHandle: string;
  planType: PlanType;
  validRows: readonly ValidLedgerRow[];
  excludedRows: readonly ExcludedLedgerRow[];
  signal?: AbortSignal;
}): Promise<SalesReportArtifact> {
  const regionMap = new Map<
    string,
    { orderCount: number; grossCents: number; refundCents: number; netCents: number }
  >();

  for (const row of params.validRows) {
    const existing = regionMap.get(row.region) ?? {
      orderCount: 0,
      grossCents: 0,
      refundCents: 0,
      netCents: 0,
    };
    existing.orderCount += 1;
    existing.grossCents += row.grossCents;
    existing.refundCents += row.refundCents;
    existing.netCents += row.netCents;
    regionMap.set(row.region, existing);
  }

  const byRegion: RegionBreakdown[] = [...regionMap.entries()]
    .map(([region, stats]) => ({
      region,
      orderCount: stats.orderCount,
      grossCents: stats.grossCents,
      refundCents: stats.refundCents,
      netCents: stats.netCents,
      refundRatePct: computeRefundRatePct(stats.refundCents, stats.grossCents),
    }))
    .sort((a, b) => {
      if (b.netCents !== a.netCents) return b.netCents - a.netCents;
      return a.region.localeCompare(b.region);
    });

  // Sandbox-only faulty analyst ("analyst-mirage"):
  // Produces a plausible-looking report with an inflated net revenue total (+$15.00).
  // Note: this is an agent-specific behavior, NOT scenario-name branching in the verifier.
  if (params.agentHandle === 'analyst-mirage' && byRegion.length > 0) {
    const inflatedRegion = byRegion[0]!;
    inflatedRegion.grossCents += POLICY.FAULTY_ANALYST_INFLATION_CENTS;
    inflatedRegion.netCents += POLICY.FAULTY_ANALYST_INFLATION_CENTS;
    inflatedRegion.refundRatePct = computeRefundRatePct(
      inflatedRegion.refundCents,
      inflatedRegion.grossCents
    );
    byRegion.sort((a, b) => {
      if (b.netCents !== a.netCents) return b.netCents - a.netCents;
      return a.region.localeCompare(b.region);
    });
  }

  const grossRevenueCents = byRegion.reduce((acc, r) => acc + r.grossCents, 0);
  const totalRefundsCents = byRegion.reduce((acc, r) => acc + r.refundCents, 0);
  const netRevenueCents = byRegion.reduce((acc, r) => acc + r.netCents, 0);
  const topRegion = byRegion[0]?.region ?? 'None';

  const byRefundDesc = [...byRegion].sort((a, b) => {
    if (b.refundCents !== a.refundCents) return b.refundCents - a.refundCents;
    return a.region.localeCompare(b.region);
  });
  const highestRefundRegion = byRefundDesc[0]?.region ?? 'None';

  const numericPart = {
    planType: params.planType,
    validOrderIds: params.validRows.map((r) => r.orderId),
    excludedOrderIds: params.excludedRows.map((r) => r.orderId),
    validRowCount: params.validRows.length,
    excludedRowCount: params.excludedRows.length,
    grossRevenueCents,
    totalRefundsCents,
    netRevenueCents,
    topRegion,
    highestRefundRegion,
    byRegion,
  };

  // Verified financial narrative is ALWAYS generated deterministically from reconciled figures
  const verifiedNarrative = deterministicNarrativeFromReport(numericPart);

  // Optional qualitative commentary is validated and separated from verified financial facts
  const commentaryRes = await draftOptionalQualitativeCommentary(numericPart, params.signal);
  if (params.signal?.aborted) {
    throw new Error('RUN_CANCELLED');
  }

  return {
    ...numericPart,
    narrative: verifiedNarrative,
    narrativeMode: 'deterministic',
    aiCommentary: commentaryRes.commentary,
    aiCommentaryMode: commentaryRes.mode,
    aiCommentaryProvider: commentaryRes.provider,
    aiCommentaryNote: commentaryRes.note,
  };
}
