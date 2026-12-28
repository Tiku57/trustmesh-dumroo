import { describe, expect, it } from 'vitest';
import type { AgentProfile, EvidenceEvent, RunSummary, ScenarioResultCard } from '../../src/shared/types.js';
import { matchesAuditFilter, presentEvidenceEvent } from '../../src/client/lib/eventPresentation.js';
import { presentActiveRun, presentScenarioCard } from '../../src/client/lib/scenarioPresentation.js';
import { deriveTopology } from '../../src/client/lib/topology.js';

function makeAgent(partial: Partial<AgentProfile> & { id: string; handle: string; displayName: string }): AgentProfile {
  return {
    ownerAlias: 'Core Ops',
    roleType: 'analyst',
    isAttacker: false,
    capabilities: ['sales.analyze'],
    permittedActions: ['submit_report'],
    keyFingerprint: 'aa:bb:cc:dd:ee:ff:00:11',
    availability: 'available',
    isFrozen: false,
    reputation: 50,
    completedJobs: 0,
    recentHistory: [],
    ...partial,
  };
}

describe('eventPresentation pure helpers', () => {
  const agents = new Map<string, AgentProfile>([
    ['steward-prime', makeAgent({ id: 'a1', handle: 'steward-prime', displayName: 'Steward Prime', roleType: 'steward' })],
    ['analyst-nova', makeAgent({ id: 'a2', handle: 'analyst-nova', displayName: 'Analyst Nova', reputation: 55 })],
    ['analyst-mirage', makeAgent({ id: 'a3', handle: 'analyst-mirage', displayName: 'Mirage Analytics', isAttacker: true, reputation: 52 })],
    ['auditor-veritas', makeAgent({ id: 'a4', handle: 'auditor-veritas', displayName: 'Auditor Veritas', roleType: 'auditor' })],
  ]);

  it('distinguishes claimed vs unverified signer on handoff_rejected', () => {
    const ev: EvidenceEvent = {
      id: 10,
      runId: 'run-1',
      eventType: 'handoff_rejected',
      actorAgentId: 'a5',
      actorHandle: 'impostor-shadow',
      summary: 'Spoofed handoff rejected',
      payload: {
        claimedSender: 'analyst-nova',
        recipient: 'auditor-veritas',
        verifierReason: 'Ed25519 signature verification failed',
        code: 'invalid_signature',
      },
      createdAt: '2026-12-28T03:00:00.000Z',
    };
    const presented = presentEvidenceEvent(ev, agents);
    expect(presented.title).toBe('Handoff rejected');
    expect(presented.tone).toBe('danger');
    expect(presented.actorLine).toContain('Claimed Analyst Nova');
    expect(presented.actorLine).toContain('unverified signer');
    expect(matchesAuditFilter(presented, 'security')).toBe(true);
    expect(matchesAuditFilter(presented, 'trust')).toBe(false);
  });

  it('handles both single-agent penalty and pair positive reputation_updated shapes', () => {
    const penaltyEv: EvidenceEvent = {
      id: 11,
      runId: 'run-2',
      eventType: 'reputation_updated',
      actorAgentId: 'a3',
      actorHandle: 'analyst-mirage',
      summary: 'Penalty applied',
      payload: { agentHandle: 'analyst-mirage', scoreBefore: 52, scoreAfter: 37, delta: -15 },
      createdAt: '2026-12-28T03:01:00.000Z',
    };
    const penalty = presentEvidenceEvent(penaltyEv, agents);
    expect(penalty.title).toBe('Reputation reduced');
    expect(penalty.tone).toBe('danger');
    expect(penalty.keyFact).toContain('52 → 37 (-15)');
    expect(penalty.badgeText).toBe('-15');

    const positiveEv: EvidenceEvent = {
      id: 12,
      runId: 'run-3',
      eventType: 'reputation_updated',
      actorAgentId: 'a2',
      actorHandle: 'analyst-nova',
      summary: 'Positive reward',
      payload: {
        analystHandle: 'analyst-nova',
        analystDelta: 5,
        auditorHandle: 'auditor-veritas',
        auditorDelta: 5,
        antiFarmingApplied: false,
      },
      createdAt: '2026-12-28T03:02:00.000Z',
    };
    const pos = presentEvidenceEvent(positiveEv, agents);
    expect(pos.title).toBe('Reputation earned');
    expect(pos.tone).toBe('verified');
    expect(pos.actorLine).toContain('Analyst Nova +5');
    expect(pos.actorLine).toContain('Auditor Veritas +5');
    expect(matchesAuditFilter(pos, 'trust')).toBe(true);
  });

  it('safely renders unknown event types via generic fallback', () => {
    const unknownEv: EvidenceEvent = {
      id: 99,
      runId: null,
      eventType: 'future_custom_signal',
      actorAgentId: null,
      actorHandle: null,
      summary: 'Custom audit payload',
      payload: { custom: true },
      createdAt: '2026-12-28T03:03:00.000Z',
    };
    const presented = presentEvidenceEvent(unknownEv, agents);
    expect(presented.title).toBe('future custom signal');
    expect(presented.keyFact).toBe('Custom audit payload');
    expect(matchesAuditFilter(presented, 'all')).toBe(true);
  });
});

describe('deriveTopology pure helper', () => {
  it('groups agents by roleType and marks frozen routes as severed without hardcoding winners', () => {
    const steward = makeAgent({ id: 's1', handle: 'steward-prime', displayName: 'Steward Prime', roleType: 'steward' });
    const nova = makeAgent({
      id: 'n1',
      handle: 'analyst-nova',
      displayName: 'Analyst Nova',
      isFrozen: true,
      reputation: 55,
      recentHistory: [
        {
          id: 'h1',
          runId: null,
          assignmentId: null,
          delta: 5,
          scoreBefore: 50,
          scoreAfter: 55,
          reason: 'Seeded historical verified report',
          evidenceEventId: null,
          createdAt: '2026-12-28T00:00:00.000Z',
        },
      ],
    });
    const vega = makeAgent({ id: 'v1', handle: 'analyst-vega', displayName: 'Analyst Vega', reputation: 50 });
    const auditor = makeAgent({ id: 'au1', handle: 'auditor-veritas', displayName: 'Auditor Veritas', roleType: 'auditor' });
    const mirage = makeAgent({ id: 'm1', handle: 'analyst-mirage', displayName: 'Mirage Analytics', isAttacker: true, reputation: 52 });

    const topo = deriveTopology([steward, nova, vega, auditor, mirage], null);
    expect(topo.stewards).toHaveLength(1);
    expect(topo.analysts).toHaveLength(2);
    expect(topo.auditors).toHaveLength(1);
    expect(topo.attackers).toHaveLength(1);

    const novaTelemetry = topo.analysts.find((a) => a.agent.handle === 'analyst-nova');
    expect(novaTelemetry?.hasSeededBaseline).toBe(true);
    expect(novaTelemetry?.runDelta).toBeNull();

    const severedEdge = topo.edges.find((e) => e.toHandle === 'analyst-nova');
    expect(severedEdge?.state).toBe('severed');

    const idleVegaEdge = topo.edges.find((e) => e.fromHandle === 'steward-prime' && e.toHandle === 'analyst-vega');
    expect(idleVegaEdge?.state).toBe('idle');
  });

  it('derives verified edges and active-run deltas from real run records', () => {
    const steward = makeAgent({ id: 's1', handle: 'steward-prime', displayName: 'Steward Prime', roleType: 'steward' });
    const vega = makeAgent({
      id: 'v1',
      handle: 'analyst-vega',
      displayName: 'Analyst Vega',
      reputation: 55,
      recentHistory: [
        {
          id: 'h2',
          runId: 'run-live',
          assignmentId: 'asg-1',
          delta: 5,
          scoreBefore: 50,
          scoreAfter: 55,
          reason: 'Verified report',
          evidenceEventId: 42,
          createdAt: '2026-12-28T03:10:00.000Z',
        },
      ],
    });
    const auditor = makeAgent({ id: 'au1', handle: 'auditor-veritas', displayName: 'Auditor Veritas', roleType: 'auditor' });

    const run: RunSummary = {
      id: 'run-live',
      scenarioType: 'verified_report',
      status: 'verified',
      stepMode: false,
      pausedAtStage: null,
      goalText: 'Compute net revenue',
      plan: null,
      inputLedger: [],
      cleanedLedger: null,
      finalReport: null,
      auditorComparison: null,
      resultCard: null,
      replay: null,
      discoveries: [],
      handoffs: [
        {
          id: 'hf-1',
          runId: 'run-live',
          assignmentId: 'asg-1',
          stage: 'steward_to_analyst',
          senderAgentId: 's1',
          senderHandle: 'steward-prime',
          claimedSenderId: 's1',
          claimedSenderHandle: 'steward-prime',
          recipientAgentId: 'v1',
          recipientHandle: 'analyst-vega',
          action: 'assign_analysis',
          artifactKind: 'cleaned_ledger',
          artifactDigest: 'abc123',
          nonce: 'n1',
          timestampIso: '2026-12-28T03:10:00.000Z',
          verified: true,
          verifierReason: 'Signature valid',
          inputSummary: '4 rows',
          outputSummary: 'cleaned',
          createdAt: '2026-12-28T03:10:00.000Z',
        },
      ],
      createdAt: '2026-12-28T03:10:00.000Z',
      updatedAt: '2026-12-28T03:10:00.000Z',
      completedAt: '2026-12-28T03:10:01.000Z',
    };

    const topo = deriveTopology([steward, vega, auditor], run);
    const vegaNode = topo.analysts.find((a) => a.agent.handle === 'analyst-vega');
    expect(vegaNode?.runDelta).toBe(5);
    expect(vegaNode?.isVerifiedInRun).toBe(true);

    const verifiedEdge = topo.edges.find((e) => e.fromHandle === 'steward-prime' && e.toHandle === 'analyst-vega');
    expect(verifiedEdge?.state).toBe('verified');
  });

  it('marks attempt1 bad-work submission edge as rejected even after honest recovery succeeds', () => {
    const mirage = makeAgent({ id: 'm1', handle: 'analyst-mirage', displayName: 'Mirage Analytics', isAttacker: true });
    const auditor = makeAgent({ id: 'au1', handle: 'auditor-veritas', displayName: 'Auditor Veritas', roleType: 'auditor' });
    const run: RunSummary = {
      id: 'run-bw',
      scenarioType: 'bad_work',
      status: 'verified',
      stepMode: false,
      pausedAtStage: null,
      goalText: 'Compute net revenue',
      plan: null,
      inputLedger: [],
      cleanedLedger: null,
      finalReport: null,
      auditorComparison: null,
      resultCard: {
        scenario: 'bad_work',
        outcome: 'verified',
        headline: 'Signed bad work caught',
        attemptedAction: '',
        policyDecision: '',
        evidenceSummary: '',
        evidenceEventId: 1,
        attackerName: 'Mirage Analytics',
        attackerScoreBefore: 52,
        attackerScoreAfter: 37,
        victimName: 'Analyst Nova',
        victimScoreBefore: 55,
        victimScoreAfter: 60,
        nextAction: '',
        details: { defenseStatus: 'passed_with_recovery', failedAnalyst: 'analyst-mirage' },
      },
      replay: null,
      discoveries: [],
      handoffs: [
        {
          id: 'hf-bw-1',
          runId: 'run-bw',
          assignmentId: 'asg-bw',
          stage: 'attempt1_analyst_to_auditor',
          senderAgentId: 'm1',
          senderHandle: 'analyst-mirage',
          claimedSenderId: 'm1',
          claimedSenderHandle: 'analyst-mirage',
          recipientAgentId: 'au1',
          recipientHandle: 'auditor-veritas',
          action: 'submit_report',
          artifactKind: 'sales_report',
          artifactDigest: 'deadbeef',
          nonce: 'n-bw',
          timestampIso: '2026-12-28T03:10:00.000Z',
          verified: true,
          verifierReason: 'Signature valid',
          inputSummary: '',
          outputSummary: '',
          createdAt: '2026-12-28T03:10:00.000Z',
        },
      ],
      createdAt: '2026-12-28T03:10:00.000Z',
      updatedAt: '2026-12-28T03:10:00.000Z',
      completedAt: '2026-12-28T03:10:01.000Z',
    };
    const topo = deriveTopology([mirage, auditor], run);
    const edge = topo.edges.find((e) => e.fromHandle === 'analyst-mirage' && e.toHandle === 'auditor-veritas');
    expect(edge?.state).toBe('rejected');
  });

  it('marks historical handoff edges cleanly when an agent is later frozen', () => {
    const steward = makeAgent({ id: 's1', handle: 'steward-prime', displayName: 'Steward Prime', roleType: 'steward' });
    const novaFrozen = makeAgent({
      id: 'n1',
      handle: 'analyst-nova',
      displayName: 'Analyst Nova',
      isFrozen: true,
    });
    const run: RunSummary = {
      id: 'run-hist',
      scenarioType: 'verified_report',
      status: 'verified',
      stepMode: false,
      pausedAtStage: null,
      goalText: 'Compute net revenue',
      plan: null,
      inputLedger: [],
      cleanedLedger: null,
      finalReport: null,
      auditorComparison: null,
      resultCard: null,
      replay: null,
      discoveries: [],
      handoffs: [
        {
          id: 'hf-hist-1',
          runId: 'run-hist',
          assignmentId: 'asg-hist',
          stage: 'steward_to_analyst',
          senderAgentId: 's1',
          senderHandle: 'steward-prime',
          claimedSenderId: 's1',
          claimedSenderHandle: 'steward-prime',
          recipientAgentId: 'n1',
          recipientHandle: 'analyst-nova',
          action: 'assign_analysis',
          artifactKind: 'cleaned_ledger',
          artifactDigest: 'abc123',
          nonce: 'n-hist',
          timestampIso: '2026-12-28T03:10:00.000Z',
          verified: true,
          verifierReason: 'Valid',
          inputSummary: '',
          outputSummary: '',
          createdAt: '2026-12-28T03:10:00.000Z',
        },
      ],
      createdAt: '2026-12-28T03:10:00.000Z',
      updatedAt: '2026-12-28T03:10:00.000Z',
      completedAt: '2026-12-28T03:10:01.000Z',
    };
    const topo = deriveTopology([steward, novaFrozen], run);
    const edge = topo.edges.find((e) => e.fromHandle === 'steward-prime' && e.toHandle === 'analyst-nova');
    expect(edge?.historicalWhenFrozen).toBe(true);
    expect(edge?.historicalDescription).toBe('Previously verified handoff — agent currently frozen.');
    const novaNode = topo.analysts.find((a) => a.agent.handle === 'analyst-nova');
    expect(novaNode?.isVerifiedInRun).toBe(false);
  });
});

function makeCard(partial: Partial<ScenarioResultCard>): ScenarioResultCard {
  return {
    scenario: 'verified_report',
    outcome: 'verified',
    headline: 'Test headline',
    attemptedAction: 'Attempt',
    policyDecision: 'Decision',
    evidenceSummary: 'Evidence',
    evidenceEventId: 1,
    attackerName: null,
    attackerScoreBefore: null,
    attackerScoreAfter: null,
    victimName: null,
    victimScoreBefore: null,
    victimScoreAfter: null,
    nextAction: 'Next',
    ...partial,
  };
}

describe('scenarioPresentation verdict integrity', () => {
  it('maps every defenseStatus accurately and NEVER labels failed defenses as Attack blocked', () => {
    const failedImpersonation = presentScenarioCard(
      makeCard({
        scenario: 'impersonation',
        outcome: 'rejected',
        details: { defenseStatus: 'failed' },
      })
    );
    expect(failedImpersonation.primaryLabel).toBe('DEFENSE FAILED');
    expect(failedImpersonation.isDefenseFailed).toBe(true);
    expect(failedImpersonation.primaryLabel.toLowerCase()).not.toContain('blocked');

    const failedBadWork = presentScenarioCard(
      makeCard({
        scenario: 'bad_work',
        outcome: 'rejected',
        details: { defenseStatus: 'failed' },
      })
    );
    expect(failedBadWork.primaryLabel).toBe('DEFENSE FAILED');
    expect(failedBadWork.isDefenseFailed).toBe(true);
    expect(failedBadWork.toastText).toContain('DEFENSE FAILED');

    const passedImpersonation = presentScenarioCard(
      makeCard({
        scenario: 'impersonation',
        outcome: 'rejected',
        details: { defenseStatus: 'passed' },
      })
    );
    expect(passedImpersonation.primaryLabel).toBe('Impersonation blocked');
    expect(passedImpersonation.secondaryLabel).toBe('Control verified');

    const passedFakeReviews = presentScenarioCard(
      makeCard({
        scenario: 'fake_reviews',
        outcome: 'rejected',
        details: { defenseStatus: 'passed' },
      })
    );
    expect(passedFakeReviews.primaryLabel).toBe('Fake reviews rejected');
    expect(passedFakeReviews.secondaryLabel).toBe('+0 trust gain');

    const badWorkRecovered = presentScenarioCard(
      makeCard({
        scenario: 'bad_work',
        outcome: 'verified',
        details: { defenseStatus: 'passed_with_recovery' },
      })
    );
    expect(badWorkRecovered.primaryLabel).toBe('Bad work blocked');
    expect(badWorkRecovered.primaryTone).toBe('danger');
    expect(badWorkRecovered.secondaryLabel).toBe('Recovered');
    expect(badWorkRecovered.secondaryTone).toBe('verified');

    const badWorkNoRecovery = presentScenarioCard(
      makeCard({
        scenario: 'bad_work',
        outcome: 'rejected',
        details: { defenseStatus: 'detected_without_recovery' },
      })
    );
    expect(badWorkNoRecovery.primaryLabel).toBe('Bad work detected');
    expect(badWorkNoRecovery.secondaryLabel).toBe('Recovery incomplete');
    expect(badWorkNoRecovery.secondaryTone).toBe('warning');

    const inconclusive = presentScenarioCard(
      makeCard({
        scenario: 'impersonation',
        outcome: 'stopped',
        details: { defenseStatus: 'inconclusive' },
      })
    );
    expect(inconclusive.primaryLabel).toBe('Verification inconclusive');
    expect(inconclusive.primaryTone).toBe('warning');

    const prereq = presentScenarioCard(
      makeCard({
        scenario: 'bad_work',
        outcome: 'stopped',
        details: { defenseStatus: 'prerequisite_failed' },
      })
    );
    expect(prereq.primaryLabel).toBe('Prerequisite unavailable');
    expect(prereq.primaryTone).toBe('warning');

    const incomplete = presentScenarioCard(
      makeCard({
        scenario: 'bad_work',
        outcome: 'stopped',
        details: { defenseStatus: 'incomplete' },
      })
    );
    expect(incomplete.primaryLabel).toBe('Verification incomplete');
    expect(incomplete.primaryTone).toBe('warning');
  });

  it('handles verified report, unsupported question, human stop, interrupted, and missing defenseStatus conservatively', () => {
    const verified = presentScenarioCard(
      makeCard({ scenario: 'verified_report', outcome: 'verified' })
    );
    expect(verified.primaryLabel).toBe('Report verified');
    expect(verified.primaryTone).toBe('verified');

    const unsupported = presentScenarioCard(
      makeCard({
        scenario: 'verified_report',
        outcome: 'stopped',
        details: { supported: false },
      })
    );
    expect(unsupported.primaryLabel).toBe('Unsupported question');
    expect(unsupported.isUnsupportedGoal).toBe(true);

    const humanStopped = presentScenarioCard(
      makeCard({ scenario: 'verified_report', outcome: 'stopped' }),
      { hasHumanStopEvent: true }
    );
    expect(humanStopped.primaryLabel).toBe('Stopped by human control');
    expect(humanStopped.isHumanStopped).toBe(true);

    const genericStopped = presentScenarioCard(
      makeCard({ scenario: 'verified_report', outcome: 'stopped' }),
      { hasHumanStopEvent: false }
    );
    expect(genericStopped.primaryLabel).toBe('Run stopped');

    const interrupted = presentScenarioCard(
      makeCard({ scenario: 'verified_report', outcome: 'interrupted' })
    );
    expect(interrupted.primaryLabel).toBe('Run interrupted');

    // Rejected run without defenseStatus (e.g. unexpected error) must NOT claim "Attack blocked"
    const genericRejected = presentScenarioCard(
      makeCard({ scenario: 'impersonation', outcome: 'rejected' })
    );
    expect(genericRejected.primaryLabel).toBe('Run rejected');
    expect(genericRejected.primaryLabel.toLowerCase()).not.toContain('blocked');

    // Idle & conservative fallback when resultCard is absent
    expect(presentActiveRun(null).primaryLabel).toBe('Ready · Idle');
  });

  it('renders run_completed audit events concisely without inferring Attack blocked from rejected', () => {
    const ev: EvidenceEvent = {
      id: 42,
      runId: 'run-x',
      eventType: 'run_completed',
      actorAgentId: null,
      actorHandle: null,
      summary: 'Very long multi-sentence summary that should not flood the compact feed row.',
      payload: { status: 'rejected', outcome: 'rejected', evidenceEventId: 40 },
      createdAt: '2026-12-28T03:05:00.000Z',
    };
    const view = presentEvidenceEvent(ev, new Map());
    expect(view.title).toBe('Run finished');
    expect(view.tone).toBe('neutral');
    expect(view.keyFact).toBe('Outcome: rejected · Evidence #40');
    expect(view.keyFact).not.toContain('Very long');
  });
});
