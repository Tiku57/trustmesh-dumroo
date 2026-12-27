import React from 'react';
import type { AgentProfile } from '../../shared/types.js';

interface AgentRosterProps {
  agents: AgentProfile[];
  busy: boolean;
  onToggleFreeze: (agentId: string, frozen: boolean) => void;
}

function AgentCard({
  agent,
  busy,
  onToggleFreeze,
}: {
  agent: AgentProfile;
  busy: boolean;
  onToggleFreeze: (agentId: string, frozen: boolean) => void;
}) {
  return (
    <article
      className={`agent-card${agent.isAttacker ? ' is-attacker' : ''}${agent.isFrozen ? ' is-frozen' : ''}`}
      data-testid={`agent-card-${agent.handle}`}
    >
      <div className="agent-card-top">
        <div>
          <div className="agent-name">{agent.displayName}</div>
          <div className="agent-handle">
            {agent.handle} · {agent.roleType}
          </div>
        </div>
        <div className="rep-badge" title="Current reputation score (0-100)">
          Rep {agent.reputation}
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
        {agent.isAttacker && (
          <span className="status-pill status-rejected">Sandbox attacker</span>
        )}
        {agent.isFrozen ? (
          <span className="status-pill status-stopped">Frozen</span>
        ) : (
          <span
            className={`status-pill ${agent.availability === 'available' ? 'status-verified' : 'status-neutral'}`}
          >
            {agent.availability}
          </span>
        )}
        <span className="status-pill status-neutral">Jobs: {agent.completedJobs}</span>
      </div>

      <dl className="agent-meta-list">
        <dt>Owner</dt>
        <dd>{agent.ownerAlias}</dd>
        <dt>Capabilities</dt>
        <dd>{agent.capabilities.join(', ')}</dd>
        <dt>Permitted</dt>
        <dd>{agent.permittedActions.join(', ')}</dd>
        <dt>Key FP</dt>
        <dd className="mono">{agent.keyFingerprint}</dd>
      </dl>

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem', marginTop: 'auto' }}>
        <button
          type="button"
          className={`btn btn-sm ${agent.isFrozen ? 'btn-primary' : 'btn-subtle'}`}
          aria-pressed={agent.isFrozen}
          aria-label={`${agent.isFrozen ? 'Unfreeze' : 'Freeze'} ${agent.displayName}`}
          disabled={busy}
          onClick={() => onToggleFreeze(agent.id, !agent.isFrozen)}
        >
          {agent.isFrozen ? 'Unfreeze' : 'Freeze'}
        </button>

        {agent.recentHistory.length > 0 && (
          <span className="control-hint">
            Last delta:{' '}
            {agent.recentHistory[0]!.delta >= 0
              ? `+${agent.recentHistory[0]!.delta}`
              : agent.recentHistory[0]!.delta}
          </span>
        )}
      </div>

      <details className="disclosure">
        <summary>Reputation history ({agent.recentHistory.length})</summary>
        <div className="disclosure-body">
          {agent.recentHistory.length === 0 ? (
            <p style={{ margin: 0 }} className="control-hint">
              No score changes yet (starts at 50).
            </p>
          ) : (
            <ul className="history-list">
              {agent.recentHistory.map((h) => (
                <li key={h.id}>
                  <strong>
                    {h.scoreBefore} → {h.scoreAfter} ({h.delta >= 0 ? `+${h.delta}` : h.delta})
                  </strong>{' '}
                  — {h.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      </details>
    </article>
  );
}

export function AgentRoster({ agents, busy, onToggleFreeze }: AgentRosterProps) {
  const coreAgents = agents.filter((a) => !a.isAttacker);
  const attackerAgents = agents.filter((a) => a.isAttacker);

  return (
    <section className="panel" aria-labelledby="agents-heading">
      <div className="panel-header">
        <h2 id="agents-heading">Agent identities &amp; permissions</h2>
        <span className="control-hint">
          Separate server-managed Ed25519 keys · Freeze excludes from discovery &amp; stops active work
        </span>
      </div>

      <div className="agent-grid">
        {coreAgents.map((agent) => (
          <AgentCard
            key={agent.id}
            agent={agent}
            busy={busy}
            onToggleFreeze={onToggleFreeze}
          />
        ))}
      </div>

      <h3>Labeled sandbox attacker accounts (inactive in normal runs)</h3>
      <div className="agent-grid">
        {attackerAgents.map((agent) => (
          <AgentCard
            key={agent.id}
            agent={agent}
            busy={busy}
            onToggleFreeze={onToggleFreeze}
          />
        ))}
      </div>
    </section>
  );
}
