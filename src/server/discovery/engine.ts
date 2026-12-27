import { POLICY, computeDiscoveryRankScore } from '../../shared/policy.js';
import type {
  AgentAvailability,
  DiscoveryCandidateEvaluation,
  DiscoveryDecision,
  NextHireReplay,
} from '../../shared/types.js';

export interface DiscoverableAgent {
  id: string;
  sandboxId: string;
  handle: string;
  displayName: string;
  ownerAlias: string;
  isAttacker: boolean;
  capabilities: string[];
  permittedActions: string[];
  availability: AgentAvailability;
  isFrozen: boolean;
  reputation: number;
  completedJobs: number;
}

export interface DiscoveryCriteria {
  sandboxId: string;
  stage: string;
  requiredCapabilities: string[];
  requiredAction: string;
  excludeAgentIds?: string[];
  requireIndependentFromOwners?: string[];
}

export function evaluateDiscovery(
  agents: readonly DiscoverableAgent[],
  criteria: DiscoveryCriteria
): DiscoveryDecision {
  const excludedIds = new Set(criteria.excludeAgentIds ?? []);
  const excludedOwners = new Set(criteria.requireIndependentFromOwners ?? []);

  const evaluations: DiscoveryCandidateEvaluation[] = [];

  for (const agent of agents) {
    const reasons: string[] = [];

    if (agent.sandboxId !== criteria.sandboxId) {
      reasons.push('Outside active sandbox scope');
    }

    const missingCaps = criteria.requiredCapabilities.filter(
      (cap) => !agent.capabilities.includes(cap)
    );
    if (missingCaps.length > 0) {
      reasons.push(`Missing capabilities: ${missingCaps.join(', ')}`);
    }

    if (!agent.permittedActions.includes(criteria.requiredAction)) {
      reasons.push(`Not permitted for action "${criteria.requiredAction}"`);
    }

    if (agent.availability !== 'available') {
      reasons.push(`Availability is "${agent.availability}" (must be "available")`);
    }

    if (agent.isFrozen) {
      reasons.push('Frozen by human control');
    }

    if (excludedIds.has(agent.id)) {
      reasons.push('Excluded from this stage (prior participant or failed assignment)');
    }

    if (excludedOwners.has(agent.ownerAlias)) {
      reasons.push(
        `Not independent: shares owner "${agent.ownerAlias}" with an upstream participant`
      );
    }

    const eligible = reasons.length === 0;
    evaluations.push({
      agentId: agent.id,
      handle: agent.handle,
      displayName: agent.displayName,
      ownerAlias: agent.ownerAlias,
      isAttacker: agent.isAttacker,
      reputation: agent.reputation,
      completedJobs: agent.completedJobs,
      availability: agent.availability,
      isFrozen: agent.isFrozen,
      eligible,
      rankScore: eligible
        ? computeDiscoveryRankScore(agent.reputation, agent.completedJobs)
        : null,
      rankPosition: null,
      exclusionReasons: reasons,
    });
  }

  const eligibleOnes = evaluations
    .filter((e) => e.eligible)
    .sort((a, b) => {
      const scoreDiff = (b.rankScore ?? -1) - (a.rankScore ?? -1);
      if (scoreDiff !== 0) return scoreDiff;
      const repDiff = b.reputation - a.reputation;
      if (repDiff !== 0) return repDiff;
      const jobDiff = b.completedJobs - a.completedJobs;
      if (jobDiff !== 0) return jobDiff;
      return a.handle.localeCompare(b.handle);
    });

  eligibleOnes.forEach((candidate, idx) => {
    candidate.rankPosition = idx + 1;
  });

  const ineligibleOnes = evaluations
    .filter((e) => !e.eligible)
    .sort((a, b) => a.handle.localeCompare(b.handle));

  const orderedCandidates = [...eligibleOnes, ...ineligibleOnes];
  const winner = eligibleOnes[0] ?? null;

  const reason = winner
    ? `Selected ${winner.displayName} (${winner.handle}) #1 with rankScore ${winner.rankScore} (reputation ${winner.reputation}, completed jobs ${winner.completedJobs}) out of ${eligibleOnes.length} eligible candidate(s).`
    : `No eligible agent qualified for stage "${criteria.stage}" (required capabilities: ${criteria.requiredCapabilities.join(', ')}; action: ${criteria.requiredAction}).`;

  return {
    stage: criteria.stage,
    requiredCapabilities: criteria.requiredCapabilities,
    requiredAction: criteria.requiredAction,
    formula: POLICY.DISCOVERY_FORMULA_TEXT,
    selectedAgentId: winner?.agentId ?? null,
    selectedHandle: winner?.handle ?? null,
    reason,
    candidates: orderedCandidates,
  };
}

export function computeNextHireReplay(
  beforeDecision: DiscoveryDecision,
  updatedAgents: readonly DiscoverableAgent[]
): NextHireReplay {
  const byId = new Map(updatedAgents.map((a) => [a.id, a]));

  // Keep the exact candidate pool (availability, freeze state, eligibility) constant to isolate reputation
  const relevantBefore = beforeDecision.candidates.filter(
    (c) => c.eligible || c.exclusionReasons.some((r) => r.startsWith('Availability is'))
  );

  const afterEligibleScored = relevantBefore
    .filter((c) => c.eligible)
    .map((c) => {
      const updated = byId.get(c.agentId);
      const repAfter = updated ? updated.reputation : c.reputation;
      const jobsAfter = updated ? updated.completedJobs : c.completedJobs;
      return {
        agentId: c.agentId,
        handle: c.handle,
        reputationAfter: repAfter,
        completedJobsAfter: jobsAfter,
        rankScoreAfter: computeDiscoveryRankScore(repAfter, jobsAfter),
      };
    })
    .sort((a, b) => {
      const scoreDiff = b.rankScoreAfter - a.rankScoreAfter;
      if (scoreDiff !== 0) return scoreDiff;
      const repDiff = b.reputationAfter - a.reputationAfter;
      if (repDiff !== 0) return repDiff;
      const jobDiff = b.completedJobsAfter - a.completedJobsAfter;
      if (jobDiff !== 0) return jobDiff;
      return a.handle.localeCompare(b.handle);
    });

  const afterRankMap = new Map<string, number>();
  afterEligibleScored.forEach((item, idx) => {
    afterRankMap.set(item.agentId, idx + 1);
  });

  const beforeWinnerHandle = beforeDecision.selectedHandle;
  const afterWinnerHandle = afterEligibleScored[0]?.handle ?? null;
  const winnerChanged = Boolean(
    beforeWinnerHandle && afterWinnerHandle && beforeWinnerHandle !== afterWinnerHandle
  );

  const rows = relevantBefore.map((c) => {
    const updated = byId.get(c.agentId);
    const repAfter = updated ? updated.reputation : c.reputation;
    return {
      agentId: c.agentId,
      handle: c.handle,
      displayName: c.displayName,
      availability: c.availability,
      reputationBefore: c.reputation,
      reputationAfter: repAfter,
      reputationDelta: repAfter - c.reputation,
      rankBefore: c.rankPosition,
      rankAfter: c.eligible ? (afterRankMap.get(c.agentId) ?? null) : null,
      eligible: c.eligible,
    };
  });

  const explanation = winnerChanged
    ? `Counterfactual replay on the identical pre-failure candidate pool: ${beforeWinnerHandle} dropped after the reputation penalty, so ${afterWinnerHandle} now wins rank #1 next time.`
    : `Counterfactual replay on the identical pre-failure candidate pool: winner remained ${afterWinnerHandle ?? 'none'} despite updated scores.`;

  return {
    label: 'Counterfactual replay — Why the next hire changed',
    explanation,
    poolNote:
      'Availability and freeze flags are held identical to the pre-failure pool to isolate the effect of reputation changes.',
    winnerChanged,
    beforeWinnerHandle,
    afterWinnerHandle,
    rows,
  };
}
