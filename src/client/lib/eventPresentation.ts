import { formatCents } from '../../shared/ledgerFixture.js';
import type { AgentProfile, EvidenceEvent } from '../../shared/types.js';

export type AuditFilter = 'all' | 'handoffs' | 'trust' | 'security';
export type EventTone = 'verified' | 'warning' | 'danger' | 'neutral';
export type EventIconKey =
  | 'shield-check'
  | 'shield-x'
  | 'shield-alert'
  | 'check'
  | 'trending-up'
  | 'trending-down'
  | 'snowflake'
  | 'lock'
  | 'play'
  | 'stop'
  | 'pause'
  | 'database'
  | 'activity'
  | 'git-compare';

export interface PresentedEvent {
  id: number;
  category: Exclude<AuditFilter, 'all'> | 'system';
  tone: EventTone;
  iconKey: EventIconKey;
  title: string;
  actorLine: string | null;
  keyFact: string;
  badgeText: string | null;
  digest: string | null;
  verifierReason: string | null;
  timeLabel: string;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v : null;
}

function asNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function nameFor(handle: string | null, agentsByHandle: Map<string, AgentProfile>): string {
  if (!handle) return 'Unknown';
  return agentsByHandle.get(handle)?.displayName ?? handle;
}

export function formatShortHash(hash: string, prefix = 6, suffix = 4): string {
  if (hash.length <= prefix + suffix + 1) return hash;
  return `${hash.slice(0, prefix)}…${hash.slice(-suffix)}`;
}

export function formatTimeHms(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  return date.toLocaleTimeString([], {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function presentEvidenceEvent(
  ev: EvidenceEvent,
  agentsByHandle: Map<string, AgentProfile>
): PresentedEvent {
  const p = ev.payload ?? {};
  const timeLabel = formatTimeHms(ev.createdAt);
  const digest = asString(p.artifactDigest);
  const verifierReason = asString(p.verifierReason);

  switch (ev.eventType) {
    case 'handoff_verified': {
      const sender = nameFor(asString(p.claimedSender) ?? ev.actorHandle, agentsByHandle);
      const recipient = nameFor(asString(p.recipient), agentsByHandle);
      const stage = asString(p.stage);
      const factParts = ['Ed25519'];
      if (digest) factParts.push(formatShortHash(digest, 8, 4));
      if (stage) factParts.push(stage.replace(/_/g, ' '));
      return {
        id: ev.id,
        category: 'handoffs',
        tone: 'verified',
        iconKey: 'shield-check',
        title: 'Handoff verified',
        actorLine: `${sender} → ${recipient}`,
        keyFact: factParts.join(' · '),
        badgeText: 'Ed25519 OK',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'handoff_rejected': {
      const claimed = asString(p.claimedSender);
      const recipient = nameFor(asString(p.recipient), agentsByHandle);
      const code = asString(p.code);
      return {
        id: ev.id,
        category: 'security',
        tone: 'danger',
        iconKey: 'shield-x',
        title: 'Handoff rejected',
        actorLine: claimed
          ? `Claimed ${nameFor(claimed, agentsByHandle)} → ${recipient} (unverified signer)`
          : `Unverified handoff → ${recipient}`,
        keyFact: code
          ? code.replace(/_/g, ' ')
          : verifierReason
            ? verifierReason.slice(0, 72)
            : 'Invalid Ed25519 signature',
        badgeText: 'Blocked',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'audit_verified': {
      const expected = asNumber(p.expectedNetRevenueCents);
      const topRegion = asString(p.topRegion);
      const analyst = nameFor(asString(p.analyst), agentsByHandle);
      const auditor = nameFor(ev.actorHandle, agentsByHandle);
      const fact =
        expected !== null
          ? `${formatCents(expected)} SQL-verified${topRegion ? ` · Top: ${topRegion}` : ''}`
          : ev.summary;
      return {
        id: ev.id,
        category: 'handoffs',
        tone: 'verified',
        iconKey: 'check',
        title: 'Report verified',
        actorLine: `${auditor} verified ${analyst}`,
        keyFact: fact,
        badgeText: 'SQL Match',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'audit_rejected': {
      const obs = asNumber(p.observedNetRevenueCents);
      const exp = asNumber(p.expectedNetRevenueCents);
      const responsible = nameFor(asString(p.responsibleAnalyst), agentsByHandle);
      const fact =
        obs !== null && exp !== null
          ? `${formatCents(obs)} submitted · ${formatCents(exp)} SQL expected`
          : ev.summary;
      return {
        id: ev.id,
        category: 'security',
        tone: 'danger',
        iconKey: 'shield-x',
        title: 'Report rejected',
        actorLine: `${responsible} · Report withheld`,
        keyFact: fact,
        badgeText: 'Mismatch',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'reputation_updated': {
      // Shape A: penalty event { agentHandle, scoreBefore, scoreAfter, delta }
      const singleHandle = asString(p.agentHandle);
      const delta = asNumber(p.delta);
      const before = asNumber(p.scoreBefore);
      const after = asNumber(p.scoreAfter);

      if (singleHandle && delta !== null) {
        const negative = delta < 0;
        const deltaStr = delta > 0 ? `+${delta}` : String(delta);
        const scoreRange = before !== null && after !== null ? `${before} → ${after}` : '';
        return {
          id: ev.id,
          category: 'trust',
          tone: negative ? 'danger' : delta > 0 ? 'verified' : 'neutral',
          iconKey: negative ? 'trending-down' : 'trending-up',
          title: negative ? 'Reputation reduced' : 'Reputation updated',
          actorLine: nameFor(singleHandle, agentsByHandle),
          keyFact: scoreRange ? `${scoreRange} (${deltaStr})` : ev.summary,
          badgeText: deltaStr,
          digest,
          verifierReason,
          timeLabel,
        };
      }

      // Shape B: positive verification pair { analystHandle, analystDelta, auditorHandle, auditorDelta, antiFarmingApplied }
      const analystH = asString(p.analystHandle);
      const auditorH = asString(p.auditorHandle);
      const aDelta = asNumber(p.analystDelta);
      const auDelta = asNumber(p.auditorDelta);
      const antiFarm = Boolean(p.antiFarmingApplied);

      const parts: string[] = [];
      if (analystH && aDelta !== null) {
        parts.push(`${nameFor(analystH, agentsByHandle)} ${aDelta >= 0 ? `+${aDelta}` : aDelta}`);
      }
      if (auditorH && auDelta !== null) {
        parts.push(`${nameFor(auditorH, agentsByHandle)} ${auDelta >= 0 ? `+${auDelta}` : auDelta}`);
      }

      const maxDelta = Math.max(aDelta ?? 0, auDelta ?? 0);
      return {
        id: ev.id,
        category: 'trust',
        tone: maxDelta > 0 ? 'verified' : 'neutral',
        iconKey: 'trending-up',
        title: antiFarm ? 'Reputation capped (repeat)' : 'Reputation earned',
        actorLine: parts.length > 0 ? parts.join(' · ') : ev.actorHandle,
        keyFact: antiFarm
          ? 'Identical resolved job between same parties (+0)'
          : 'Verified independent completion',
        badgeText: maxDelta > 0 ? `+${maxDelta}` : '+0',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'review_accepted': {
      const label = asString(p.label) ?? 'Review accepted';
      return {
        id: ev.id,
        category: 'trust',
        tone: 'verified',
        iconKey: 'check',
        title: label,
        actorLine: nameFor(ev.actorHandle, agentsByHandle),
        keyFact: 'Independent receipt verified · +0 trust gain',
        badgeText: '+0 rep',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'review_rejected': {
      const label = asString(p.label) ?? 'Fake review blocked';
      const reason = asString(p.reason) ?? ev.summary;
      return {
        id: ev.id,
        category: 'security',
        tone: 'danger',
        iconKey: 'shield-alert',
        title: label,
        actorLine: nameFor(ev.actorHandle, agentsByHandle),
        keyFact: reason,
        badgeText: 'Rejected',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'discovery_completed': {
      const stage = asString(p.stage);
      const selected = asString(p.selectedHandle);
      const rankScore = asNumber(p.rankScore);
      const eligibleCount = asNumber(p.eligibleCount);
      const factParts: string[] = [];
      if (rankScore !== null) factParts.push(`rankScore ${rankScore}`);
      if (eligibleCount !== null) factParts.push(`${eligibleCount} eligible`);
      return {
        id: ev.id,
        category: 'handoffs',
        tone: selected ? 'neutral' : 'warning',
        iconKey: 'git-compare',
        title: selected ? 'Partner discovered' : 'No eligible partner',
        actorLine: stage
          ? `${stage.replace(/_/g, ' ')} → ${selected ? nameFor(selected, agentsByHandle) : 'none'}`
          : null,
        keyFact:
          factParts.length > 0
            ? factParts.join(' · ')
            : selected
              ? `Selected ${nameFor(selected, agentsByHandle)}`
              : 'No candidate passed policy filters',
        badgeText: selected ? 'Selected' : 'Halted',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'agent_frozen': {
      const handle = asString(p.handle) ?? ev.actorHandle;
      return {
        id: ev.id,
        category: 'security',
        tone: 'danger',
        iconKey: 'lock',
        title: 'Agent frozen',
        actorLine: nameFor(handle, agentsByHandle),
        keyFact: p.cancelledRunId
          ? 'Excluded from discovery · Active run cancelled'
          : 'Excluded from runtime discovery by human control',
        badgeText: 'Frozen',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'agent_unfrozen': {
      const handle = asString(p.handle) ?? ev.actorHandle;
      return {
        id: ev.id,
        category: 'security',
        tone: 'neutral',
        iconKey: 'snowflake',
        title: 'Agent unfrozen',
        actorLine: nameFor(handle, agentsByHandle),
        keyFact: 'Eligible for future discovery (cancelled work stays cancelled)',
        badgeText: 'Active',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'checkpoint_paused': {
      const stage = asString(p.stage) ?? 'checkpoint';
      return {
        id: ev.id,
        category: 'security',
        tone: 'warning',
        iconKey: 'pause',
        title: 'Checkpoint paused',
        actorLine: stage.replace(/_/g, ' '),
        keyFact: 'Awaiting Continue next step, Stop run, or Freeze',
        badgeText: 'Paused',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'checkpoint_resumed': {
      const stage = asString(p.stage) ?? 'checkpoint';
      return {
        id: ev.id,
        category: 'handoffs',
        tone: 'neutral',
        iconKey: 'play',
        title: 'Checkpoint resumed',
        actorLine: stage.replace(/_/g, ' '),
        keyFact: 'Continuing signed pipeline',
        badgeText: null,
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'run_stopped':
    case 'run_interrupted': {
      const isInterrupted = ev.eventType === 'run_interrupted';
      return {
        id: ev.id,
        category: 'security',
        tone: isInterrupted ? 'warning' : 'danger',
        iconKey: 'stop',
        title: isInterrupted ? 'Run interrupted' : 'Run stopped',
        actorLine: isInterrupted ? 'Server recovery' : 'Human control',
        keyFact: isInterrupted
          ? 'Recovered as interrupted on restart'
          : 'Cancellation persisted · work tokens invalidated',
        badgeText: isInterrupted ? 'Interrupted' : 'Stopped',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'plan_unsupported':
    case 'prerequisite_blocked':
    case 'pipeline_blocked':
    case 'run_error': {
      return {
        id: ev.id,
        category: 'security',
        tone: ev.eventType === 'run_error' ? 'danger' : 'warning',
        iconKey: 'shield-alert',
        title:
          ev.eventType === 'plan_unsupported'
            ? 'Unsupported question halted'
            : ev.eventType === 'prerequisite_blocked'
              ? 'Prerequisite not met'
              : ev.eventType === 'pipeline_blocked'
                ? 'Pipeline blocked'
                : 'Run error',
        actorLine: ev.actorHandle ? nameFor(ev.actorHandle, agentsByHandle) : null,
        keyFact: asString(p.unsupportedReason) ?? asString(p.error) ?? ev.summary,
        badgeText: 'Halted',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'steward_validated': {
      const valid = asNumber(p.validCount);
      const excl = asNumber(p.excludedCount);
      const planType = asString(p.planType);
      const planMode = asString(p.planMode);
      return {
        id: ev.id,
        category: 'handoffs',
        tone: 'neutral',
        iconKey: 'database',
        title: 'Ledger validated',
        actorLine: nameFor(ev.actorHandle, agentsByHandle),
        keyFact:
          valid !== null && excl !== null
            ? `${valid} valid · ${excl} excluded${planType ? ` · ${planType}` : ''}${planMode ? ` (${planMode})` : ''}`
            : ev.summary,
        badgeText: null,
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'recovery_initiated': {
      const excluded = asString(p.excludedAgent);
      return {
        id: ev.id,
        category: 'security',
        tone: 'warning',
        iconKey: 'git-compare',
        title: 'Recovery initiated',
        actorLine: excluded ? `Excluded ${nameFor(excluded, agentsByHandle)}` : null,
        keyFact: 'Re-discovering honest replacement analyst',
        badgeText: 'Retry',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'fixture_disclosed': {
      return {
        id: ev.id,
        category: 'security',
        tone: 'neutral',
        iconKey: 'activity',
        title: 'Scenario fixture disclosed',
        actorLine: 'In-memory availability scope',
        keyFact: 'Persistent agent registry unmodified',
        badgeText: 'Disclosed',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'run_started': {
      const scenario = asString(p.scenarioType) ?? 'scenario';
      const rowCount = asNumber(p.rowCount);
      return {
        id: ev.id,
        category: 'system',
        tone: 'neutral',
        iconKey: 'play',
        title: `Run started · ${scenario.replace(/_/g, ' ')}`,
        actorLine: p.stepMode ? 'Step-through checkpoints ON' : 'Automatic execution',
        keyFact: rowCount !== null ? `${rowCount} synthetic rows loaded` : 'Execution initialized',
        badgeText: null,
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'run_completed': {
      // run_completed payload only contains { status, outcome, evidenceEventId } (no defenseStatus).
      // Render conservatively without inferring "Attack blocked" from rejected or parsing summary text.
      const status = asString(p.status);
      const outcome = asString(p.outcome) ?? status;
      const evidenceId = asNumber(p.evidenceEventId);
      const tone: EventTone =
        outcome === 'verified'
          ? 'verified'
          : outcome === 'stopped' || outcome === 'interrupted'
            ? 'warning'
            : 'neutral';
      const factParts: string[] = [];
      if (outcome) factParts.push(`Outcome: ${outcome}`);
      if (evidenceId !== null) factParts.push(`Evidence #${evidenceId}`);
      return {
        id: ev.id,
        category: 'system',
        tone,
        iconKey: outcome === 'verified' ? 'check' : 'activity',
        title: 'Run finished',
        actorLine: null,
        keyFact: factParts.length > 0 ? factParts.join(' · ') : 'Expand to inspect full verdict',
        badgeText: outcome ? outcome.toUpperCase() : null,
        digest,
        verifierReason,
        timeLabel,
      };
    }

    case 'sandbox_initialized': {
      return {
        id: ev.id,
        category: 'system',
        tone: 'neutral',
        iconKey: 'database',
        title: 'Sandbox initialized',
        actorLine: 'Isolated PostgreSQL workspace',
        keyFact: 'Provisioned per-agent Ed25519 keypairs',
        badgeText: 'Ready',
        digest,
        verifierReason,
        timeLabel,
      };
    }

    default: {
      return {
        id: ev.id,
        category: 'system',
        tone: 'neutral',
        iconKey: 'activity',
        title: ev.eventType.replace(/_/g, ' '),
        actorLine: ev.actorHandle ? nameFor(ev.actorHandle, agentsByHandle) : null,
        keyFact: ev.summary,
        badgeText: null,
        digest,
        verifierReason,
        timeLabel,
      };
    }
  }
}

export function matchesAuditFilter(item: PresentedEvent, filter: AuditFilter): boolean {
  if (filter === 'all') return true;
  return item.category === filter;
}
