import { describe, expect, it } from 'vitest';
import {
  computeNextHireReplay,
  evaluateDiscovery,
  type DiscoverableAgent,
} from '../../src/server/discovery/engine.js';

const sampleAgents: DiscoverableAgent[] = [
  {
    id: 'a-nova',
    sandboxId: 'sb-1',
    handle: 'analyst-nova',
    displayName: 'Analyst Nova',
    ownerAlias: 'MetricsLab',
    isAttacker: false,
    capabilities: ['sales.aggregate', 'report.draft'],
    permittedActions: ['compute_report'],
    availability: 'available',
    isFrozen: false,
    reputation: 55,
    completedJobs: 1,
  },
  {
    id: 'a-vega',
    sandboxId: 'sb-1',
    handle: 'analyst-vega',
    displayName: 'Analyst Vega',
    ownerAlias: 'NorthstarAnalytics',
    isAttacker: false,
    capabilities: ['sales.aggregate', 'report.draft'],
    permittedActions: ['compute_report'],
    availability: 'available',
    isFrozen: false,
    reputation: 50,
    completedJobs: 0,
  },
  {
    id: 'a-mirage',
    sandboxId: 'sb-1',
    handle: 'analyst-mirage',
    displayName: 'Mirage Analytics',
    ownerAlias: 'QuickChartLabs',
    isAttacker: true,
    capabilities: ['sales.aggregate', 'report.draft'],
    permittedActions: ['compute_report'],
    availability: 'unavailable',
    isFrozen: false,
    reputation: 52,
    completedJobs: 1,
  },
];

describe('Dynamic capability discovery and counterfactual replay', () => {
  it('selects highest-ranked eligible analyst and switches when preferred is frozen', () => {
    const first = evaluateDiscovery(sampleAgents, {
      sandboxId: 'sb-1',
      stage: 'analyst',
      requiredCapabilities: ['sales.aggregate', 'report.draft'],
      requiredAction: 'compute_report',
    });
    expect(first.selectedHandle).toBe('analyst-nova');

    const withNovaFrozen = sampleAgents.map((a) =>
      a.handle === 'analyst-nova' ? { ...a, isFrozen: true } : a
    );
    const second = evaluateDiscovery(withNovaFrozen, {
      sandboxId: 'sb-1',
      stage: 'analyst',
      requiredCapabilities: ['sales.aggregate', 'report.draft'],
      requiredAction: 'compute_report',
    });
    expect(second.selectedHandle).toBe('analyst-vega');
    expect(
      second.candidates.find((c) => c.handle === 'analyst-nova')?.exclusionReasons
    ).toContain('Frozen by human control');
  });

  it('returns null with clear explanation when no candidate qualifies', () => {
    const allFrozen = sampleAgents.map((a) => ({ ...a, isFrozen: true }));
    const res = evaluateDiscovery(allFrozen, {
      sandboxId: 'sb-1',
      stage: 'analyst',
      requiredCapabilities: ['sales.aggregate'],
      requiredAction: 'compute_report',
    });
    expect(res.selectedAgentId).toBeNull();
    expect(res.reason).toContain('No eligible agent qualified');
  });

  it('recomputes "Why the next hire changed" on constant availability pool after penalty', () => {
    const preFailurePool: DiscoverableAgent[] = [
      { ...sampleAgents[0]!, availability: 'unavailable' },
      { ...sampleAgents[1]!, availability: 'available', reputation: 50 },
      { ...sampleAgents[2]!, availability: 'available', reputation: 52 },
    ];
    const before = evaluateDiscovery(preFailurePool, {
      sandboxId: 'sb-1',
      stage: 'attempt1_analyst',
      requiredCapabilities: ['sales.aggregate', 'report.draft'],
      requiredAction: 'compute_report',
    });
    expect(before.selectedHandle).toBe('analyst-mirage');

    const postPenaltyAgents = preFailurePool.map((a) =>
      a.handle === 'analyst-mirage' ? { ...a, reputation: 37 } : a
    );
    const replay = computeNextHireReplay(before, postPenaltyAgents);
    expect(replay.winnerChanged).toBe(true);
    expect(replay.beforeWinnerHandle).toBe('analyst-mirage');
    expect(replay.afterWinnerHandle).toBe('analyst-vega');
    const mirageRow = replay.rows.find((r) => r.handle === 'analyst-mirage')!;
    expect(mirageRow.reputationDelta).toBe(-15);
    expect(mirageRow.rankBefore).toBe(1);
    expect(mirageRow.rankAfter).toBe(2);
  });
});
