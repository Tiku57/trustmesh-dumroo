import React from 'react';
import { Fingerprint, ShieldAlert } from 'lucide-react';
import type { AgentProfile } from '../../shared/types.js';
import { StatusBadge } from './StatusBadge.js';

interface AgentRosterProps {
  agents: AgentProfile[];
  inspectedAgentId: string | null;
  onInspectAgent: (agentId: string, triggerEl: HTMLButtonElement | null) => void;
}

function shortFp(fp: string): string {
  if (fp.length <= 18) return fp;
  return `${fp.slice(0, 10)}…${fp.slice(-6)}`;
}

function AgentDirectoryTable({
  agents,
  caption,
  inspectedAgentId,
  onInspectAgent,
}: {
  agents: AgentProfile[];
  caption: string;
  inspectedAgentId: string | null;
  onInspectAgent: (agentId: string, triggerEl: HTMLButtonElement | null) => void;
}) {
  return (
    <div className="table-wrapper" tabIndex={0} role="region" aria-label={caption}>
      <table className="data-table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            <th scope="col">Agent</th>
            <th scope="col">Owner</th>
            <th scope="col">Capabilities &amp; Permissions</th>
            <th scope="col">Ed25519 Key</th>
            <th scope="col">Rep / Jobs</th>
            <th scope="col">State</th>
            <th scope="col">Details</th>
          </tr>
        </thead>
        <tbody>
          {agents.map((agent) => {
            const hasSeeded = agent.recentHistory.some(
              (h) => h.runId === null && h.reason.toLowerCase().includes('seeded')
            );
            return (
              <tr
                key={agent.id}
                className={inspectedAgentId === agent.id ? 'row-highlight' : undefined}
              >
                <th scope="row">
                  <div style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                    {agent.displayName}
                  </div>
                  <div className="subtle-text mono">
                    {agent.handle} · {agent.roleType}
                  </div>
                </th>
                <td>{agent.ownerAlias}</td>
                <td>
                  <div className="mono" style={{ fontSize: '11.5px' }}>
                    {agent.capabilities.join(', ')}
                  </div>
                  <div className="subtle-text mono" style={{ fontSize: '11px' }}>
                    Permitted: {agent.permittedActions.join(', ')}
                  </div>
                </td>
                <td className="mono" title={agent.keyFingerprint}>
                  {shortFp(agent.keyFingerprint)}
                </td>
                <td className="mono">
                  <strong>{agent.reputation}</strong> / {agent.completedJobs}
                  {hasSeeded && (
                    <div className="subtle-text" style={{ fontFamily: 'var(--font-sans)' }}>
                      Seeded history
                    </div>
                  )}
                </td>
                <td>
                  {agent.isFrozen ? (
                    <StatusBadge tone="danger" label="Frozen" icon="frozen" />
                  ) : (
                    <StatusBadge
                      tone={agent.availability === 'available' ? 'verified' : 'warning'}
                      label={agent.availability}
                    />
                  )}
                </td>
                <td>
                  <button
                    type="button"
                    className="btn btn-xs btn-ghost"
                    onClick={(e) => onInspectAgent(agent.id, e.currentTarget)}
                  >
                    Inspect
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function AgentRoster({ agents, inspectedAgentId, onInspectAgent }: AgentRosterProps) {
  const coreAgents = agents.filter((a) => !a.isAttacker);
  const attackerAgents = agents.filter((a) => a.isAttacker);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
      <div className="subtle-text" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        <Fingerprint size={14} aria-hidden="true" />
        <span>
          Separate server-managed Ed25519 keys · Use Freeze / Unfreeze directly on topology nodes.
        </span>
      </div>

      <AgentDirectoryTable
        agents={coreAgents}
        caption={`Core network agents (${coreAgents.length})`}
        inspectedAgentId={inspectedAgentId}
        onInspectAgent={onInspectAgent}
      />

      <div className="subtle-text" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
        <ShieldAlert size={14} aria-hidden="true" />
        <span>Labeled sandbox attacker accounts (inactive in normal verified runs)</span>
      </div>

      <AgentDirectoryTable
        agents={attackerAgents}
        caption={`Sandbox attack identities (${attackerAgents.length})`}
        inspectedAgentId={inspectedAgentId}
        onInspectAgent={onInspectAgent}
      />
    </div>
  );
}
