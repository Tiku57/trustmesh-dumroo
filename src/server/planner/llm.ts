import { z } from 'zod';
import { getConfig } from '../config.js';
import { POLICY } from '../../shared/policy.js';
import type {
  GoalSelectionMode,
  PlanType,
  ReportPlan,
  SalesReportArtifact,
} from '../../shared/types.js';
import { ALLOWED_REGIONS, formatCents } from '../../shared/ledgerFixture.js';

export type VerifiedNumericReport = Omit<
  SalesReportArtifact,
  | 'narrative'
  | 'narrativeMode'
  | 'aiCommentary'
  | 'aiCommentaryMode'
  | 'aiCommentaryProvider'
  | 'aiCommentaryNote'
>;

const llmPlanSchema = z.discriminatedUnion('supported', [
  z.object({
    supported: z.literal(true),
    planType: z.enum(['regional_net_revenue', 'refund_impact_by_region']),
    interpretedGoal: z.string().trim().min(5).max(160),
    metricLabel: z.string().trim().min(3).max(80),
  }),
  z.object({
    supported: z.literal(false),
    interpretedGoal: z.string().trim().min(5).max(160),
    unsupportedReason: z.string().trim().min(5).max(200),
  }),
]);

const llmCommentarySchema = z.object({
  commentary: z.string().trim().min(12).max(280),
});

export type PlannerTransport = (
  prompt: string,
  signal: AbortSignal
) => Promise<string>;

let customTransportForTests: PlannerTransport | null = null;

export function setPlannerTransportForTests(transport: PlannerTransport | null): void {
  customTransportForTests = transport;
}

const PLAN_LABELS: Record<PlanType, { metricLabel: string; interpretedGoal: string }> = {
  regional_net_revenue: {
    metricLabel: 'Net revenue by region & top-performing region',
    interpretedGoal: 'Aggregate net revenue by region and rank the top-performing region.',
  },
  refund_impact_by_region: {
    metricLabel: 'Refund impact & net vs gross revenue by region',
    interpretedGoal: 'Measure regional refund totals, refund rates, and highest-refund region alongside net vs gross revenue.',
  },
};

const LEADING_COMMAND_VERB_RE =
  /^(?:please\s+)?(?:return|show|give(?:\s+me)?|list|output|print|display|report|compute|calculate|find|get|tell\s+me|what\s+(?:is|are)|which)\b[\s:,-]*/i;

const REFUND_METRIC_RE =
  /\b(?:refund|refunds|refunded|refund\s+rate|refund\s+rates|refund\s+impact|refund\s+total|refund\s+totals|refund\s+share|refund\s+percentage|chargeback|chargebacks|product\s+returns?|order\s+returns?|customer\s+returns?|returned\s+orders?|return\s+rates?)\b/i;

const REVENUE_METRIC_RE =
  /\b(?:net\s+revenue|gross\s+revenue|sales\s+revenue|total\s+revenue|regional\s+revenue|revenue|net\s+sales|gross\s+sales|total\s+sales|regional\s+sales|sales\s+totals?|sales\s+by\s+region|sales\s+breakdown|order\s+revenue|sales)\b/i;

const UNSUPPORTED_METRIC_RE =
  /\b(?:population|populations|demographic|demographics|census|profit\s+margin|profit\s+margins|margins?|profit|profits|profitability|cost|costs|cogs|expense|expenses|ebitda|roi|inventory|stock\s+level|stock\s+levels|stock\s+price|stock\s+prices|warehouse|sku|skus|supply\s+chain|employee|employees|staff|headcount|payroll|salary|salaries|hr|hiring|attrition|tax|taxes|forecast|forecasts|forecasting|predict|prediction|predictions|project|projection|next\s+quarter|q[1-4]\s+forecast|churn|retention|ltv|cac|conversion\s+rate|traffic|clicks|crypto|bitcoin|weather|poem|haiku|joke|password|sql\s+injection)\b/i;

export function classifyGoalIntentDeterministically(goalText: string): {
  supported: boolean;
  planType: PlanType | null;
  interpretedGoal: string;
  unsupportedReason?: string;
} {
  const trimmed = goalText.trim();
  if (trimmed.length < 3) {
    return {
      supported: false,
      planType: null,
      interpretedGoal: 'Empty or incomplete business question.',
      unsupportedReason:
        'Business question is too short. Ask about regional net revenue or regional refund impact on the synthetic sales ledger.',
    };
  }

  // Strip leading imperative command verbs (e.g., "Return net sales by region") so command
  // phrasing like "return" is never misclassified as product returns/refunds.
  const metricClause = trimmed.replace(LEADING_COMMAND_VERB_RE, '').trim();

  // Reject any request asking for metrics or attributes not present in the synthetic sales ledger
  // (e.g., population, profit margin/costs, demographics, inventory, employee metrics, forecasts).
  const unsupportedMatch = trimmed.match(UNSUPPORTED_METRIC_RE);
  if (unsupportedMatch) {
    const requested = unsupportedMatch[0].toLowerCase();
    return {
      supported: false,
      planType: null,
      interpretedGoal: `Unsupported metric requested ("${requested}"): "${trimmed.slice(0, 100)}"`,
      unsupportedReason: `Unsupported business question: the synthetic sales ledger only contains order quantities, unit prices, regions, and refunds — it does not contain "${requested}" data. Supported plans are "regional_net_revenue" and "refund_impact_by_region".`,
    };
  }

  const hasRefundMetric = REFUND_METRIC_RE.test(metricClause);
  const hasRevenueMetric = REVENUE_METRIC_RE.test(metricClause);

  if (hasRefundMetric) {
    return {
      supported: true,
      planType: 'refund_impact_by_region',
      interpretedGoal:
        'Interpreted refund-metric question: compute regional refund totals, refund rates, and net vs gross revenue.',
    };
  }

  if (hasRevenueMetric) {
    return {
      supported: true,
      planType: 'regional_net_revenue',
      interpretedGoal:
        'Interpreted sales/revenue question: compute regional net revenue and identify the top-performing region.',
    };
  }

  return {
    supported: false,
    planType: null,
    interpretedGoal: `Ambiguous or unsupported goal: "${trimmed.slice(0, 100)}"`,
    unsupportedReason:
      'Unsupported business question: specify a supported ledger metric such as regional net revenue/sales ("regional_net_revenue") or regional refund totals/rates ("refund_impact_by_region").',
  };
}

export function deterministicPlanFromGoal(
  goalText: string,
  requestedGoalSelection: GoalSelectionMode = 'auto',
  fallbackReason?: string
): ReportPlan {
  const provider = 'Deterministic parser';

  // When an explicit dropdown plan is selected (not 'auto'), honor it explicitly and disclose any conflict
  if (requestedGoalSelection !== 'auto') {
    const label = PLAN_LABELS[requestedGoalSelection];
    const textCheck = classifyGoalIntentDeterministically(goalText);
    const conflictNote =
      textCheck.supported && textCheck.planType && textCheck.planType !== requestedGoalSelection
        ? ` Note: explicit dropdown plan "${requestedGoalSelection}" overrode question wording suggesting "${textCheck.planType}".`
        : '';

    return {
      supported: true,
      planType: requestedGoalSelection,
      selectionSource: 'explicit_dropdown',
      requestedGoalSelection,
      goalText,
      interpretedGoal: `${label.interpretedGoal}${conflictNote}`,
      metricLabel: label.metricLabel,
      groupBy: 'region',
      mode: 'deterministic',
      provider,
      providerNote:
        (fallbackReason ?? 'Explicit plan selected via dropdown (authoritative over preset text)') +
        conflictNote,
    };
  }

  // Otherwise ('auto'), genuinely interpret the user's typed business question
  const classified = classifyGoalIntentDeterministically(goalText);
  if (!classified.supported || !classified.planType) {
    return {
      supported: false,
      planType: null,
      selectionSource: 'question_interpreted',
      requestedGoalSelection: 'auto',
      goalText,
      interpretedGoal: classified.interpretedGoal,
      metricLabel: 'Unsupported goal (execution halted)',
      groupBy: 'region',
      mode: 'deterministic',
      provider,
      providerNote:
        fallbackReason ??
        'Deterministic intent parser (no server LLM key configured — unsupported question rejected honestly)',
      unsupportedReason: classified.unsupportedReason,
    };
  }

  const label = PLAN_LABELS[classified.planType];
  return {
    supported: true,
    planType: classified.planType,
    selectionSource: 'question_interpreted',
    requestedGoalSelection: 'auto',
    goalText,
    interpretedGoal: classified.interpretedGoal,
    metricLabel: label.metricLabel,
    groupBy: 'region',
    mode: 'deterministic',
    provider,
    providerNote:
      fallbackReason ??
      'Deterministic intent parser (no server LLM key configured — 100% reproducible)',
  };
}

export function deterministicNarrativeFromReport(report: VerifiedNumericReport): string {
  const base = `Verified ${report.validRowCount} valid orders (${report.excludedRowCount} excluded). Net revenue is ${formatCents(report.netRevenueCents)} (gross ${formatCents(report.grossRevenueCents)} less ${formatCents(report.totalRefundsCents)} in refunds).`;
  if (report.planType === 'refund_impact_by_region') {
    const topRefund = report.byRegion.find((r) => r.region === report.highestRefundRegion);
    const rate = topRefund ? `${topRefund.refundRatePct}%` : '0%';
    return `${base} Highest refund impact is in ${report.highestRefundRegion} (${formatCents(topRefund?.refundCents ?? 0)}, ${rate} of gross); top net region is ${report.topRegion}.`;
  }
  const top = report.byRegion.find((r) => r.region === report.topRegion);
  return `${base} Top region is ${report.topRegion} with ${formatCents(top?.netCents ?? 0)} net revenue across ${top?.orderCount ?? 0} valid order(s).`;
}

/**
 * Validates optional LLM-generated qualitative commentary against the reconciled report.
 * Rejects any invented/contradictory dollar amounts, percentages, or wrong region winners.
 */
export function validateModelCommentary(
  commentary: string,
  report: VerifiedNumericReport
): { valid: boolean; reason: string } {
  const text = commentary.trim();
  if (text.length < 12 || text.length > 280) {
    return { valid: false, reason: 'Commentary length outside allowed bounds (12-280 chars).' };
  }

  // Build exact set of verified dollar amounts (in integer cents) from the reconciled report
  const allowedCents = new Set<number>([
    report.netRevenueCents,
    report.grossRevenueCents,
    report.totalRefundsCents,
  ]);
  const allowedPcts = new Set<number>();
  for (const reg of report.byRegion) {
    allowedCents.add(reg.grossCents);
    allowedCents.add(reg.refundCents);
    allowedCents.add(reg.netCents);
    allowedPcts.add(reg.refundRatePct);
  }

  // Check every dollar figure mentioned in commentary (e.g. $105, $105.00, $1,234.50)
  const dollarMatches = text.match(/\$\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?/g) ?? [];
  for (const raw of dollarMatches) {
    const numeric = Number(raw.replace(/[$,\s]/g, ''));
    if (!Number.isFinite(numeric)) {
      return { valid: false, reason: `Malformed currency value "${raw}" in commentary.` };
    }
    const cents = Math.round(numeric * 100);
    if (!allowedCents.has(cents)) {
      return {
        valid: false,
        reason: `Unverified or contradictory currency figure "${raw}" not present in SQL-reconciled report.`,
      };
    }
  }

  // Check every percentage mentioned in commentary (e.g. 25%, 4.76%)
  const pctMatches = text.match(/[0-9]+(?:\.[0-9]+)?\s*%/g) ?? [];
  for (const raw of pctMatches) {
    const numeric = Number(raw.replace(/[%\s]/g, ''));
    if (!Number.isFinite(numeric)) {
      return { valid: false, reason: `Malformed percentage "${raw}" in commentary.` };
    }
    const matched = [...allowedPcts].some((p) => Math.abs(p - numeric) < 0.015);
    if (!matched) {
      return {
        valid: false,
        reason: `Unverified percentage "${raw}" not present in SQL-reconciled region refund rates.`,
      };
    }
  }

  // Check for contradictory region winner claims
  const lower = text.toLowerCase();
  for (const region of ALLOWED_REGIONS) {
    const rLower = region.toLowerCase();
    if (region !== report.topRegion) {
      const wrongTopPatterns = [
        new RegExp(`\\b${rLower}\\b[^.]{0,35}\\b(top|leading|highest\\s+net|best)\\s+region\\b`, 'i'),
        new RegExp(`\\b(top|leading|highest\\s+net|best)\\s+region\\b[^.]{0,25}\\b${rLower}\\b`, 'i'),
      ];
      if (wrongTopPatterns.some((re) => re.test(lower))) {
        return {
          valid: false,
          reason: `Contradictory top-region claim: commentary named "${region}" while verified top region is "${report.topRegion}".`,
        };
      }
    }
    if (region !== report.highestRefundRegion) {
      const wrongRefundPatterns = [
        new RegExp(`\\b${rLower}\\b[^.]{0,35}\\bhighest\\s+refund`, 'i'),
        new RegExp(`\\bhighest\\s+refund[^.]{0,25}\\b${rLower}\\b`, 'i'),
      ];
      if (wrongRefundPatterns.some((re) => re.test(lower))) {
        return {
          valid: false,
          reason: `Contradictory refund-region claim: commentary named "${region}" while verified highest-refund region is "${report.highestRefundRegion}".`,
        };
      }
    }
  }

  return { valid: true, reason: 'Qualitative commentary passed schema and consistency checks.' };
}

function activeProviderLabel(): string {
  const config = getConfig();
  if (customTransportForTests) return 'Configured model transport';
  if (config.geminiApiKey) return `Gemini (${config.geminiModel})`;
  if (config.openaiApiKey) return `OpenAI (${config.openaiModel})`;
  return 'Deterministic parser';
}

async function callServerLlm(prompt: string, signal: AbortSignal): Promise<string> {
  if (customTransportForTests) {
    return customTransportForTests(prompt, signal);
  }

  const config = getConfig();
  if (config.geminiApiKey) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent`;
    const isGemini25 = config.geminiModel.startsWith('gemini-2.5');
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.geminiApiKey,
      },
      signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: 256,
          responseMimeType: 'application/json',
          ...(isGemini25 ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      }),
    });
    if (res.status === 429) {
      throw new Error('Gemini rate limit (HTTP 429)');
    }
    if (!res.ok) {
      throw new Error(`Gemini HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) throw new Error('Gemini returned empty response');
    return text;
  }

  if (config.openaiApiKey) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.openaiApiKey}`,
      },
      signal,
      body: JSON.stringify({
        model: config.openaiModel,
        temperature: 0,
        max_tokens: 256,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'Return strict JSON matching the requested schema.' },
          { role: 'user', content: prompt },
        ],
      }),
    });
    if (res.status === 429) {
      throw new Error('OpenAI rate limit (HTTP 429)');
    }
    if (!res.ok) {
      throw new Error(`OpenAI HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const text = json.choices?.[0]?.message?.content;
    if (!text) throw new Error('OpenAI returned empty response');
    return text;
  }

  throw new Error('NO_LLM_KEY');
}

function createBoundedAbortSignal(parentSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error('LLM_TIMEOUT'));
  }, POLICY.LLM_TIMEOUT_MS);

  const onParentAbort = () => {
    controller.abort(parentSignal?.reason ?? new Error('RUN_CANCELLED'));
  };

  if (parentSignal) {
    if (parentSignal.aborted) {
      onParentAbort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parentSignal) {
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    },
  };
}

export async function planBusinessGoal(
  goalText: string,
  requestedGoalSelection: GoalSelectionMode = 'auto',
  parentSignal?: AbortSignal
): Promise<ReportPlan> {
  // Explicit dropdown plan selection is authoritative — do not override it via LLM guesswork
  if (requestedGoalSelection !== 'auto') {
    return deterministicPlanFromGoal(goalText, requestedGoalSelection);
  }

  const config = getConfig();
  const canTryModel = config.llmAvailable || Boolean(customTransportForTests);

  if (!canTryModel) {
    return deterministicPlanFromGoal(goalText, 'auto');
  }

  const { signal, cleanup } = createBoundedAbortSignal(parentSignal);
  const provider = activeProviderLabel();
  try {
    const prompt = [
      'You are the Steward planner for a synthetic regional sales ledger containing ONLY: order_id, region, quantity, unit_price_cents, refund_cents.',
      'Only two plans are supported:',
      '1) "regional_net_revenue": net revenue or net/gross sales by region and top-performing region',
      '2) "refund_impact_by_region": regional refund totals, refund rates, and net vs gross revenue',
      'If the question asks for any metric not in the ledger (e.g., population, profit margin, costs, demographics, inventory, employee performance, forecasts, unrelated topics), return supported=false.',
      'Return strict JSON:',
      '  Supported: {"supported": true, "planType": "regional_net_revenue" | "refund_impact_by_region", "interpretedGoal": "1 short sentence", "metricLabel": "3-8 word label"}',
      '  Unsupported: {"supported": false, "interpretedGoal": "1 short sentence", "unsupportedReason": "clear explanation"}',
      `Question: ${goalText.slice(0, POLICY.MAX_GOAL_LENGTH)}`,
    ].join('\n');

    const raw = await callServerLlm(prompt, signal);
    const parsed = llmPlanSchema.parse(JSON.parse(raw));

    if (!parsed.supported) {
      return {
        supported: false,
        planType: null,
        selectionSource: 'question_interpreted',
        requestedGoalSelection: 'auto',
        goalText,
        interpretedGoal: parsed.interpretedGoal,
        metricLabel: 'Unsupported goal (execution halted)',
        groupBy: 'region',
        mode: 'llm',
        provider,
        providerNote: `Live AI planning via ${provider} (Zod-validated: unsupported question rejected)`,
        unsupportedReason: parsed.unsupportedReason,
      };
    }

    return {
      supported: true,
      planType: parsed.planType,
      selectionSource: 'question_interpreted',
      requestedGoalSelection: 'auto',
      goalText,
      interpretedGoal: parsed.interpretedGoal,
      metricLabel: parsed.metricLabel,
      groupBy: 'region',
      mode: 'llm',
      provider,
      providerNote: `Live AI planning via ${provider} (Zod-validated structured plan)`,
    };
  } catch (err) {
    if (parentSignal?.aborted) {
      throw new Error('RUN_CANCELLED');
    }
    const reason = err instanceof Error ? err.message : 'Model failure';
    return deterministicPlanFromGoal(
      goalText,
      'auto',
      `Deterministic fallback (${provider} unavailable or invalid output: ${reason})`
    );
  } finally {
    cleanup();
  }
}

export async function draftOptionalQualitativeCommentary(
  report: VerifiedNumericReport,
  parentSignal?: AbortSignal
): Promise<{
  commentary: string | null;
  mode: 'none' | 'llm_qualitative' | 'rejected_fallback';
  provider: string | null;
  note: string | null;
}> {
  const config = getConfig();
  const canTryModel = config.llmAvailable || Boolean(customTransportForTests);

  if (!canTryModel) {
    return {
      commentary: null,
      mode: 'none',
      provider: null,
      note: 'No server LLM key configured; displaying verified deterministic summary only.',
    };
  }

  const provider = activeProviderLabel();
  const { signal, cleanup } = createBoundedAbortSignal(parentSignal);
  try {
    const prompt = [
      'Write 1-2 concise qualitative business-takeaway sentences about this synthetic regional sales report.',
      'Strict rules: Do NOT invent any dollar amounts or percentages. If you cite any number, it must match the exact values below. Do NOT contradict topRegion or highestRefundRegion.',
      'Return strict JSON: {"commentary": "..."}',
      JSON.stringify({
        planType: report.planType,
        netRevenue: formatCents(report.netRevenueCents),
        grossRevenue: formatCents(report.grossRevenueCents),
        refunds: formatCents(report.totalRefundsCents),
        topRegion: report.topRegion,
        highestRefundRegion: report.highestRefundRegion,
        byRegion: report.byRegion.map((r) => ({
          region: r.region,
          orders: r.orderCount,
          net: formatCents(r.netCents),
          refunds: formatCents(r.refundCents),
          refundRatePct: r.refundRatePct,
        })),
      }),
    ].join('\n');

    const raw = await callServerLlm(prompt, signal);
    const parsed = llmCommentarySchema.parse(JSON.parse(raw));
    const check = validateModelCommentary(parsed.commentary, report);
    if (!check.valid) {
      return {
        commentary: null,
        mode: 'rejected_fallback',
        provider,
        note: `Model commentary discarded (${check.reason}) — showing verified deterministic summary only.`,
      };
    }

    return {
      commentary: parsed.commentary,
      mode: 'llm_qualitative',
      provider,
      note: `Optional qualitative commentary via ${provider} (consistency-checked; numeric figures above come solely from SQL verification).`,
    };
  } catch (err) {
    if (parentSignal?.aborted) {
      throw new Error('RUN_CANCELLED');
    }
    const reason = err instanceof Error ? err.message : 'Model failure';
    return {
      commentary: null,
      mode: 'rejected_fallback',
      provider,
      note: `Model commentary unavailable (${reason}) — showing verified deterministic summary only.`,
    };
  } finally {
    cleanup();
  }
}
