import type { AgentProfile, HandoffRecord, RunSummary } from '../../shared/types.js';

export type EdgeVisualState = 'idle' | 'selected' | 'verified' | 'rejected' | 'severed';

export interface DerivedTopologyEdge {
  id: string;
  fromAgentId: string;
  toAgentId: string;
  fromHandle: string;
  toHandle: string;
  state: EdgeVisualState;
  label: string;
  handoff: HandoffRecord | null;
  historicalWhenFrozen: boolean;
  historicalDescription: string | null;
}

export interface AgentNodeTelemetry {
  agent: AgentProfile;
  runDelta: number | null;
  hasSeededBaseline: boolean;
  isSelectedInRun: boolean;
  isRejectedInRun: boolean;
  isVerifiedInRun: boolean;
  isRelevantAttacker: boolean;
}

export interface DerivedTopology {
  stewards: AgentNodeTelemetry[];
  analysts: AgentNodeTelemetry[];
  auditors: AgentNodeTelemetry[];
  attackers: AgentNodeTelemetry[];
  edges: DerivedTopologyEdge[];
  activeHandoffKey: string | null;
}

export function deriveTopology(
  agents: readonly AgentProfile[],
  activeRun: RunSummary | null
): DerivedTopology {
  const byId = new Map(agents.map((a) => [a.id, a]));
  const selectedIds = new Set<string>();
  const verifiedAgentIds = new Set<string>();
  const rejectedAgentIds = new Set<string>();
  const involvedAttackerIds = new Set<string>();

  if (activeRun) {
    for (const d of activeRun.discoveries) {
      if (d.selectedAgentId) {
        selectedIds.add(d.selectedAgentId);
        const found = byId.get(d.selectedAgentId);
        if (found?.isAttacker) involvedAttackerIds.add(found.id);
      }
    }
    for (const h of activeRun.handoffs) {
      if (h.verified) {
        verifiedAgentIds.add(h.claimedSenderId);
        verifiedAgentIds.add(h.recipientAgentId);
      } else {
        rejectedAgentIds.add(h.senderAgentId);
      }
      const actualSender = byId.get(h.senderAgentId);
      if (actualSender?.isAttacker) involvedAttackerIds.add(actualSender.id);
    }
    // Bad work failed analyst (if rejected by SQL audit even though Ed25519 signature passed)
    const failedHandle =
      typeof activeRun.resultCard?.details?.failedAnalyst === 'string'
        ? activeRun.resultCard.details.failedAnalyst
        : null;
    if (failedHandle) {
      const failed = agents.find((a) => a.handle === failedHandle);
      if (failed) {
        rejectedAgentIds.add(failed.id);
        if (failed.isAttacker) involvedAttackerIds.add(failed.id);
      }
    }
    if (activeRun.scenarioType === 'impersonation') {
      const imp = agents.find((a) => a.handle === 'impostor-shadow');
      if (imp) involvedAttackerIds.add(imp.id);
    } else if (activeRun.scenarioType === 'fake_reviews') {
      for (const a of agents) {
        if (a.isAttacker && a.capabilities.includes('review.submit')) {
          involvedAttackerIds.add(a.id);
        }
      }
      const mirage = agents.find((a) => a.handle === 'analyst-mirage');
      if (mirage) involvedAttackerIds.add(mirage.id);
    } else if (activeRun.scenarioType === 'bad_work') {
      const mirage = agents.find((a) => a.handle === 'analyst-mirage');
      if (mirage) involvedAttackerIds.add(mirage.id);
    }
  }

  const toTelemetry = (agent: AgentProfile): AgentNodeTelemetry => {
    let runDelta: number | null = null;
    if (activeRun) {
      const runEntries = agent.recentHistory.filter((h) => h.runId === activeRun.id);
      if (runEntries.length > 0) {
        runDelta = runEntries.reduce((sum, h) => sum + h.delta, 0);
      }
    }
    const hasSeededBaseline = agent.recentHistory.some(
      (h) => h.runId === null && h.reason.toLowerCase().includes('seeded')
    );

    return {
      agent,
      runDelta,
      hasSeededBaseline,
      isSelectedInRun: selectedIds.has(agent.id),
      isRejectedInRun: rejectedAgentIds.has(agent.id),
      isVerifiedInRun:
        !agent.isFrozen && verifiedAgentIds.has(agent.id) && !rejectedAgentIds.has(agent.id),
      isRelevantAttacker: agent.isAttacker && involvedAttackerIds.has(agent.id),
    };
  };

  const stewards = agents.filter((a) => !a.isAttacker && a.roleType === 'steward').map(toTelemetry);
  const analysts = agents.filter((a) => !a.isAttacker && a.roleType === 'analyst').map(toTelemetry);
  const auditors = agents.filter((a) => !a.isAttacker && a.roleType === 'auditor').map(toTelemetry);
  const attackers = agents.filter((a) => a.isAttacker).map(toTelemetry);

  // Build authentic edges from core candidate routes + real handoffs in activeRun
  const edges: DerivedTopologyEdge[] = [];
  const edgeMap = new Map<string, DerivedTopologyEdge>();

  const upsertEdge = (
    from: AgentProfile,
    to: AgentProfile,
    state: EdgeVisualState,
    label: string,
    handoff: HandoffRecord | null
  ) => {
    const key = `${from.id}->${to.id}`;
    const frozenEndpoint = from.isFrozen || to.isFrozen;
    const effectiveState: EdgeVisualState =
      state === 'idle' && frozenEndpoint ? 'severed' : state;
    const historicalWhenFrozen = Boolean(handoff && frozenEndpoint);
    const historicalDescription = historicalWhenFrozen
      ? state === 'verified'
        ? 'Previously verified handoff — agent currently frozen.'
        : 'Previously rejected handoff — agent currently frozen.'
      : null;
    edgeMap.set(key, {
      id: key,
      fromAgentId: from.id,
      toAgentId: to.id,
      fromHandle: from.handle,
      toHandle: to.handle,
      state: effectiveState,
      label: historicalDescription ?? label,
      handoff,
      historicalWhenFrozen,
      historicalDescription,
    });
  };

  // Candidate routes between core stages (dashed neutral idle routes)
  for (const s of stewards) {
    for (const an of analysts) {
      const selected = selectedIds.has(an.agent.id);
      upsertEdge(
        s.agent,
        an.agent,
        selected ? 'selected' : 'idle',
        selected ? 'Selected route' : 'Possible route',
        null
      );
    }
  }
  for (const an of analysts) {
    for (const au of auditors) {
      const selected = selectedIds.has(an.agent.id) && selectedIds.has(au.agent.id);
      upsertEdge(
        an.agent,
        au.agent,
        selected ? 'selected' : 'idle',
        selected ? 'Selected audit route' : 'Possible route',
        null
      );
    }
  }

  // Overlay actual committed handoffs from activeRun
  if (activeRun) {
    for (const h of activeRun.handoffs) {
      const from = byId.get(h.verified ? h.claimedSenderId : h.senderAgentId);
      const to = byId.get(h.recipientAgentId);
      if (!from || !to) continue;

      // If bad work was rejected by auditor, show rejected audit outcome on Mirage -> Auditor edge
      const failedHandle =
        typeof activeRun.resultCard?.details?.failedAnalyst === 'string'
          ? activeRun.resultCard.details.failedAnalyst
          : null;
      const isBadWorkRejectedEdge =
        h.stage === 'attempt1_analyst_to_auditor' && failedHandle === from.handle;

      const state: EdgeVisualState = !h.verified
        ? 'rejected'
        : isBadWorkRejectedEdge
          ? 'rejected'
          : 'verified';
      const label = !h.verified
        ? 'Rejected signature'
        : isBadWorkRejectedEdge
          ? 'Signed · SQL audit rejected'
          : 'Verified Ed25519 handoff';
      upsertEdge(from, to, state, label, h);
    }
  }

  for (const e of edgeMap.values()) {
    edges.push(e);
  }

  const lastHandoff = activeRun?.handoffs[activeRun.handoffs.length - 1] ?? null;
  const activeHandoffKey = lastHandoff
    ? `${lastHandoff.verified ? lastHandoff.claimedSenderId : lastHandoff.senderAgentId}->${lastHandoff.recipientAgentId}:${lastHandoff.id}`
    : null;

  return {
    stewards,
    analysts,
    auditors,
    attackers,
    edges,
    activeHandoffKey,
  };
}
