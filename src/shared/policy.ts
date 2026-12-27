export const POLICY = {
  // Reputation policy (all deltas bounded to [MIN_REPUTATION, MAX_REPUTATION])
  INITIAL_REPUTATION: 50,
  VERIFIED_COMPLETION_DELTA: 5,
  REJECTED_WORK_DELTA: -15,
  MIN_REPUTATION: 0,
  MAX_REPUTATION: 100,

  // Discovery ranking weights (live-modifiable in finalist call)
  DISCOVERY_REPUTATION_WEIGHT: 10,
  DISCOVERY_JOBS_CAP: 20,
  DISCOVERY_FORMULA_TEXT:
    'rankScore = reputation * 10 + min(completedJobs, 20); tie-break = handle ASC',

  // Cryptographic handoff freshness
  HANDOFF_MAX_AGE_MS: 5 * 60 * 1000,
  HANDOFF_MAX_FUTURE_SKEW_MS: 30 * 1000,

  // Sandbox safety & input bounds
  RATE_LIMIT_WINDOW_MS: 60 * 1000,
  RATE_LIMIT_MAX_RUNS_PER_WINDOW: 30,
  MAX_GOAL_LENGTH: 240,
  MIN_EDITABLE_QUANTITY: 1,
  MAX_EDITABLE_QUANTITY: 999,
  LLM_TIMEOUT_MS: 4500,

  // Bad work deterministic tamper offset (+1500 cents = +$15.00 plausible inflation)
  FAULTY_ANALYST_INFLATION_CENTS: 1500,
} as const;

export function clampReputation(score: number): number {
  return Math.max(POLICY.MIN_REPUTATION, Math.min(POLICY.MAX_REPUTATION, Math.round(score)));
}

export function computeDiscoveryRankScore(reputation: number, completedJobs: number): number {
  return (
    reputation * POLICY.DISCOVERY_REPUTATION_WEIGHT +
    Math.min(completedJobs, POLICY.DISCOVERY_JOBS_CAP)
  );
}
