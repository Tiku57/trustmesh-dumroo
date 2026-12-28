import React from 'react';
import {
  Activity,
  FileCheck2,
  ShieldAlert,
  Snowflake,
  Unlock,
  Workflow,
} from 'lucide-react';
import type { AgentNodeTelemetry } from '../lib/topology.js';
import { StatusBadge } from './StatusBadge.js';

interface AgentNodeProps {
  telemetry: AgentNodeTelemetry;
  isInspected: boolean;
  isBusy: boolean;
  isPendingFreeze: boolean;
  nodeRef?: (el: HTMLElement | null) => void;
  onInspect: (agentId: string, triggerEl: HTMLButtonElement | null) => void;
  onToggleFreeze: (agentId: string, frozen: boolean) => void;
}

function roleLabel(roleType: AgentNodeTelemetry['agent']['roleType'], isAttacker: boolean): string {
  if (isAttacker) {
    if (roleType === 'analyst') return 'Faulty analyst';
    return 'Sandbox attacker';
  }
  switch (roleType) {
    case 'steward':
      return 'Steward';
    case 'analyst':
      return 'Analyst';
    case 'auditor':
      return 'Independent auditor';
    default:
      return roleType;
  }
}

function RoleIcon({
  roleType,
  isAttacker,
}: {
  roleType: AgentNodeTelemetry['agent']['roleType'];
  isAttacker: boolean;
}) {
  if (isAttacker) return <ShieldAlert size={14} aria-hidden="true" />;
  switch (roleType) {
    case 'steward':
      return <Workflow size={14} aria-hidden="true" />;
    case 'auditor':
      return <FileCheck2 size={14} aria-hidden="true" />;
    default:
      return <Activity size={14} aria-hidden="true" />;
  }
}

export function AgentNode({
  telemetry,
  isInspected,
  isBusy,
  isPendingFreeze,
  nodeRef,
  onInspect,
  onToggleFreeze,
}: AgentNodeProps) {
  const {
    agent,
    runDelta,
    hasSeededBaseline,
    isSelectedInRun,
    isRejectedInRun,
    isVerifiedInRun,
    isRelevantAttacker,
  } = telemetry;

  const classes = [
    'agent-node',
    agent.isAttacker ? 'is-attacker' : '',
    isRelevantAttacker ? 'is-relevant' : '',
    agent.isFrozen ? 'is-frozen' : '',
    isRejectedInRun && !agent.isFrozen ? 'is-rejected' : '',
    isVerifiedInRun && !agent.isFrozen ? 'is-verified' : '',
    isInspected ? 'is-selected' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const statusBadge = () => {
    if (agent.isFrozen) {
      return <StatusBadge tone="danger" label="Frozen" icon="frozen" />;
    }
    if (isRejectedInRun) {
      return <StatusBadge tone="danger" label="Blocked" icon="blocked" />;
    }
    if (isVerifiedInRun) {
      return <StatusBadge tone="verified" label="Verified" icon="check" />;
    }
    if (isSelectedInRun) {
      return <StatusBadge tone="neutral" label="Selected" />;
    }
    if (agent.isAttacker) {
      return <StatusBadge tone="neutral" label="Sandbox" />;
    }
    if (agent.availability === 'available') {
      return <StatusBadge tone="neutral" label="Available" />;
    }
    return <StatusBadge tone="warning" label={agent.availability} />;
  };

  const freezeButtonText = isPendingFreeze
    ? agent.isFrozen
      ? 'Unfreezing…'
      : 'Freezing…'
    : agent.isFrozen
      ? 'Unfreeze'
      : 'Freeze';

  return (
    <article
      ref={nodeRef}
      className={classes}
      data-testid={`agent-card-${agent.handle}`}
      data-agent-id={agent.id}
    >
      <div className="node-top">
        <button
          type="button"
          className="node-inspect-trigger"
          aria-expanded={isInspected}
          aria-label={`Inspect ${agent.displayName}`}
          onClick={(e) => onInspect(agent.id, e.currentTarget)}
        >
          <span className="node-role-icon">
            <RoleIcon roleType={agent.roleType} isAttacker={agent.isAttacker} />
          </span>
          <span className="node-title-wrap">
            <span className="node-name">{agent.displayName}</span>
            <span className="node-sub">
              {roleLabel(agent.roleType, agent.isAttacker)}
            </span>
          </span>
        </button>
        {statusBadge()}
      </div>

      <div className="node-metrics">
        <div className="node-rep" title="Current reputation score (0–100)">
          <span className="rep-label">Rep </span>
          <span className="rep-value">{agent.reputation}</span>
        </div>

        {runDelta !== null ? (
          <span
            className={`delta-chip ${
              runDelta > 0 ? 'delta-pos' : runDelta < 0 ? 'delta-neg' : 'delta-zero'
            }`}
            title="Score change during the latest run"
          >
            {runDelta > 0 ? `+${runDelta}` : runDelta === 0 ? '+0' : runDelta}
          </span>
        ) : hasSeededBaseline ? (
          <span className="subtle-text" title="Includes seeded synthetic baseline history">
            Seeded
          </span>
        ) : (
          <span className="subtle-text mono">{agent.completedJobs} jobs</span>
        )}
      </div>

      <div className="node-footer">
        <span className="subtle-text mono" title={`Handle: ${agent.handle}`}>
          {agent.handle}
        </span>

        <button
          type="button"
          className={`btn btn-xs ${agent.isFrozen ? 'btn-primary' : 'btn-ghost'}`}
          aria-pressed={agent.isFrozen}
          aria-label={`${agent.isFrozen ? 'Unfreeze' : 'Freeze'} ${agent.displayName}`}
          disabled={isBusy}
          onClick={() => onToggleFreeze(agent.id, !agent.isFrozen)}
        >
          {agent.isFrozen ? (
            <Unlock size={12} aria-hidden="true" />
          ) : (
            <Snowflake size={12} aria-hidden="true" />
          )}
          <span>{freezeButtonText}</span>
        </button>
      </div>
    </article>
  );
}
