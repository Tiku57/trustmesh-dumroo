import { z } from 'zod';
import { getConfig } from '../config.js';
import { POLICY } from '../../shared/policy.js';
import type { PlanType, ReportPlan, SalesReportArtifact } from '../../shared/types.js';
import { formatCents } from '../../shared/ledgerFixture.js';

const llmPlanSchema = z.object({
  planType: z.enum(['regional_net_revenue', 'refund_impact_by_region']),
  metricLabel: z.string().min(3).max(80),
});

const llmNarrativeSchema = z.object({
  narrative: z.string().min(10).max(420),
});

export type PlannerTransport = (
  prompt: string,
  signal: AbortSignal
) => Promise<string>;

let customTransportForTests: PlannerTransport | null = null;

export function setPlannerTransportForTests(transport: PlannerTransport | null): void {
  customTransportForTests = transport;
}

export function deterministicPlanFromGoal(
  goalText: string,
  preferredPlan?: PlanType,
  fallbackReason?: string
): ReportPlan {
  const lower = goalText.toLowerCase();
  const isRefund =
    preferredPlan === 'refund_impact_by_region' ||
    (preferredPlan === undefined && (lower.includes('refund') || lower.includes('return')));

  const planType: PlanType = isRefund ? 'refund_impact_by_region' : 'regional_net_revenue';
  return {
    planType,
    goalText,
    metricLabel:
      planType === 'refund_impact_by_region'
        ? 'Refund impact & net vs gross revenue by region'
        : 'Net revenue by region & top-performing region',
    groupBy: 'region',
    mode: 'deterministic',
    providerNote:
      fallbackReason ??
      'Deterministic preset mode (no server LLM key configured — 100% reproducible)',
  };
}

export function deterministicNarrativeFromReport(
  report: Omit<SalesReportArtifact, 'narrative' | 'narrativeMode'>
): string {
  const base = `Verified ${report.validRowCount} valid orders (${report.excludedRowCount} excluded). Net revenue is ${formatCents(report.netRevenueCents)} (gross ${formatCents(report.grossRevenueCents)} less ${formatCents(report.totalRefundsCents)} in refunds).`;
  if (report.planType === 'refund_impact_by_region') {
    const topRefund = report.byRegion.find((r) => r.region === report.highestRefundRegion);
    const rate = topRefund ? `${topRefund.refundRatePct}%` : '0%';
    return `${base} Highest refund impact is in ${report.highestRefundRegion} (${formatCents(topRefund?.refundCents ?? 0)}, ${rate} of gross); top net region is ${report.topRegion}.`;
  }
  const top = report.byRegion.find((r) => r.region === report.topRegion);
  return `${base} Top region is ${report.topRegion} with ${formatCents(top?.netCents ?? 0)} net revenue across ${top?.orderCount ?? 0} valid order(s).`;
}

async function callServerLlm(prompt: string, signal: AbortSignal): Promise<string> {
  if (customTransportForTests) {
    return customTransportForTests(prompt, signal);
  }

  const config = getConfig();
  if (config.geminiApiKey) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(config.geminiModel)}:generateContent?key=${encodeURIComponent(config.geminiApiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0,
          responseMimeType: 'application/json',
        },
      }),
    });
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
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: 'Return strict JSON matching the requested schema.' },
          { role: 'user', content: prompt },
        ],
      }),
    });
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
  preferredPlan: PlanType | undefined,
  parentSignal?: AbortSignal
): Promise<ReportPlan> {
  const config = getConfig();
  const canTryModel = config.llmAvailable || Boolean(customTransportForTests);

  if (!canTryModel) {
    return deterministicPlanFromGoal(goalText, preferredPlan);
  }

  const { signal, cleanup } = createBoundedAbortSignal(parentSignal);
  try {
    const prompt = [
      'Map the synthetic sales report goal to one of two supported plans.',
      'Allowed planType values: "regional_net_revenue" or "refund_impact_by_region".',
      'Return JSON: {"planType": "...", "metricLabel": "short 3-8 word label"}',
      `Goal: ${goalText.slice(0, POLICY.MAX_GOAL_LENGTH)}`,
    ].join('\n');

    const raw = await callServerLlm(prompt, signal);
    const parsed = llmPlanSchema.parse(JSON.parse(raw));
    const providerName = customTransportForTests
      ? 'Configured model transport'
      : config.geminiApiKey
        ? `Gemini (${config.geminiModel})`
        : `OpenAI (${config.openaiModel})`;

    return {
      planType: parsed.planType,
      goalText,
      metricLabel: parsed.metricLabel,
      groupBy: 'region',
      mode: 'llm',
      providerNote: `Model-driven plan via ${providerName} (Zod-validated)`,
    };
  } catch (err) {
    if (parentSignal?.aborted) {
      throw new Error('RUN_CANCELLED');
    }
    const reason = err instanceof Error ? err.message : 'Model failure';
    return deterministicPlanFromGoal(
      goalText,
      preferredPlan,
      `Deterministic fallback (model unavailable or invalid output: ${reason})`
    );
  } finally {
    cleanup();
  }
}

export async function draftReportNarrative(
  report: Omit<SalesReportArtifact, 'narrative' | 'narrativeMode'>,
  parentSignal?: AbortSignal
): Promise<{ narrative: string; mode: 'llm' | 'deterministic' }> {
  const config = getConfig();
  const canTryModel = config.llmAvailable || Boolean(customTransportForTests);

  if (!canTryModel) {
    return { narrative: deterministicNarrativeFromReport(report), mode: 'deterministic' };
  }

  const { signal, cleanup } = createBoundedAbortSignal(parentSignal);
  try {
    const prompt = [
      'Write a concise 2-sentence business summary of these verified synthetic sales numbers.',
      'Do not invent numbers. Return JSON: {"narrative": "..."}',
      JSON.stringify({
        planType: report.planType,
        netRevenue: formatCents(report.netRevenueCents),
        grossRevenue: formatCents(report.grossRevenueCents),
        refunds: formatCents(report.totalRefundsCents),
        topRegion: report.topRegion,
        highestRefundRegion: report.highestRefundRegion,
        validRows: report.validRowCount,
        excludedRows: report.excludedRowCount,
      }),
    ].join('\n');

    const raw = await callServerLlm(prompt, signal);
    const parsed = llmNarrativeSchema.parse(JSON.parse(raw));
    return { narrative: parsed.narrative, mode: 'llm' };
  } catch {
    if (parentSignal?.aborted) {
      throw new Error('RUN_CANCELLED');
    }
    return { narrative: deterministicNarrativeFromReport(report), mode: 'deterministic' };
  } finally {
    cleanup();
  }
}
