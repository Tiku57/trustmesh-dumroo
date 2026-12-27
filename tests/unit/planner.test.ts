import { afterEach, describe, expect, it } from 'vitest';
import {
  classifyGoalIntentDeterministically,
  deterministicNarrativeFromReport,
  deterministicPlanFromGoal,
  draftOptionalQualitativeCommentary,
  planBusinessGoal,
  setPlannerTransportForTests,
  validateModelCommentary,
  type VerifiedNumericReport,
} from '../../src/server/planner/llm.js';

const sampleReport: VerifiedNumericReport = {
  planType: 'regional_net_revenue',
  validOrderIds: ['ORD-101', 'ORD-102', 'ORD-103', 'ORD-104'],
  excludedOrderIds: ['ORD-101', 'ORD-105'],
  validRowCount: 4,
  excludedRowCount: 2,
  grossRevenueCents: 11200,
  totalRefundsCents: 700,
  netRevenueCents: 10500,
  topRegion: 'North',
  highestRefundRegion: 'West',
  byRegion: [
    { region: 'North', orderCount: 1, grossCents: 5000, refundCents: 0, netCents: 5000, refundRatePct: 0 },
    { region: 'East', orderCount: 2, grossCents: 4200, refundCents: 200, netCents: 4000, refundRatePct: 4.76 },
    { region: 'West', orderCount: 1, grossCents: 2000, refundCents: 500, netCents: 1500, refundRatePct: 25 },
  ],
};

describe('Business question planning consistency (P1.1 & P1.2)', () => {
  afterEach(() => {
    setPlannerTransportForTests(null);
  });

  it.each([
    ['Regional net sales', 'regional_net_revenue'],
    ['Return net sales by region', 'regional_net_revenue'],
    ['Which region has the highest regional net revenue?', 'regional_net_revenue'],
    ['Which region led net sales revenue?', 'regional_net_revenue'],
    ['Regional refund totals', 'refund_impact_by_region'],
    ['Highest regional refund rate', 'refund_impact_by_region'],
    ['Compare refund rates and refund impact by region', 'refund_impact_by_region'],
  ] as const)(
    'interprets supported question "%s" as %s in auto mode',
    (question, expectedPlan) => {
      const plan = deterministicPlanFromGoal(question, 'auto');
      expect(plan.supported).toBe(true);
      expect(plan.planType).toBe(expectedPlan);
      expect(plan.selectionSource).toBe('question_interpreted');
    }
  );

  it('honors explicit dropdown plan selection and discloses conflicting wording', () => {
    const plan = deterministicPlanFromGoal(
      'Analyze refund impact by region',
      'regional_net_revenue'
    );
    expect(plan.supported).toBe(true);
    expect(plan.planType).toBe('regional_net_revenue');
    expect(plan.selectionSource).toBe('explicit_dropdown');
    expect(plan.providerNote).toContain('overrode question wording');
  });

  it.each([
    'What is the population of each region?',
    'Which region had the highest profit margin?',
    'Show customer demographics by region',
    'What are the inventory levels by region?',
    'Compare employee performance by region',
    'Show regional performance',
    'Compare all regions',
    'Predict Q4 stock prices for tech companies',
    'Write a short poem about cats',
    'Calculate employee payroll taxes',
    'hello world',
  ])('rejects unsupported or ambiguous question "%s" honestly', (question) => {
    const cls = classifyGoalIntentDeterministically(question);
    expect(cls.supported).toBe(false);
    expect(cls.planType).toBeNull();
    expect(cls.unsupportedReason).toBeTruthy();

    const plan = deterministicPlanFromGoal(question, 'auto');
    expect(plan.supported).toBe(false);
    expect(plan.planType).toBeNull();
  });

  it('uses live LLM structured plan when configured and falls back cleanly on errors', async () => {
    setPlannerTransportForTests(async () =>
      JSON.stringify({
        supported: true,
        planType: 'refund_impact_by_region',
        interpretedGoal: 'Rank regions by refund burden and refund rate.',
        metricLabel: 'Regional refund impact analysis',
      })
    );
    const livePlan = await planBusinessGoal('Where are returns hurting us most?', 'auto');
    expect(livePlan.mode).toBe('llm');
    expect(livePlan.supported).toBe(true);
    expect(livePlan.planType).toBe('refund_impact_by_region');
    expect(livePlan.interpretedGoal).toContain('refund');

    // Unsupported question rejected by LLM
    setPlannerTransportForTests(async () =>
      JSON.stringify({
        supported: false,
        interpretedGoal: 'Forecast next year stock market returns.',
        unsupportedReason: 'Stock forecasting is outside the synthetic sales ledger.',
      })
    );
    const unsupportedLive = await planBusinessGoal('Forecast next year stock prices', 'auto');
    expect(unsupportedLive.mode).toBe('llm');
    expect(unsupportedLive.supported).toBe(false);
    expect(unsupportedLive.planType).toBeNull();

    // Malformed output / rate limit -> deterministic fallback
    setPlannerTransportForTests(async () => {
      throw new Error('Gemini rate limit (HTTP 429)');
    });
    const fallback = await planBusinessGoal('Which region has the highest refunds?', 'auto');
    expect(fallback.mode).toBe('deterministic');
    expect(fallback.supported).toBe(true);
    expect(fallback.planType).toBe('refund_impact_by_region');
    expect(fallback.providerNote).toContain('Deterministic fallback');
    expect(fallback.providerNote).toContain('429');
  });
});

describe('Verified summary & optional AI commentary guards (P1.4)', () => {
  afterEach(() => {
    setPlannerTransportForTests(null);
  });

  it('renders deterministic verified summary from reconciled structured metrics', () => {
    const summary = deterministicNarrativeFromReport(sampleReport);
    expect(summary).toContain('$105.00');
    expect(summary).toContain('North');
  });

  it('accepts consistent qualitative commentary and rejects contradictory or invented figures', () => {
    expect(
      validateModelCommentary(
        'North led regional net revenue at $50.00 while West had the highest refund rate at 25%.',
        sampleReport
      ).valid
    ).toBe(true);

    // Invented dollar amount
    expect(
      validateModelCommentary('Total net revenue reached $999.00 across regions.', sampleReport).valid
    ).toBe(false);

    // Invented percentage
    expect(
      validateModelCommentary('West experienced an 88% refund rate this cycle.', sampleReport).valid
    ).toBe(false);

    // Contradictory top region
    expect(
      validateModelCommentary('West is the top region for net revenue overall.', sampleReport).valid
    ).toBe(false);

    // Contradictory highest refund region
    expect(
      validateModelCommentary('North had the highest refund impact across the ledger.', sampleReport)
        .valid
    ).toBe(false);
  });

  it('falls back cleanly when model commentary is malformed or contradictory', async () => {
    setPlannerTransportForTests(async () =>
      JSON.stringify({ commentary: 'East is the top region with $888.00 in sales.' })
    );
    const rejected = await draftOptionalQualitativeCommentary(sampleReport);
    expect(rejected.commentary).toBeNull();
    expect(rejected.mode).toBe('rejected_fallback');
    expect(rejected.note).toContain('discarded');

    setPlannerTransportForTests(async () => '{not valid json');
    const malformed = await draftOptionalQualitativeCommentary(sampleReport);
    expect(malformed.commentary).toBeNull();
    expect(malformed.mode).toBe('rejected_fallback');

    setPlannerTransportForTests(async () =>
      JSON.stringify({
        commentary: 'North led net performance while West showed elevated refund pressure at 25%.',
      })
    );
    const accepted = await draftOptionalQualitativeCommentary(sampleReport);
    expect(accepted.mode).toBe('llm_qualitative');
    expect(accepted.commentary).toContain('North');
  });
});
