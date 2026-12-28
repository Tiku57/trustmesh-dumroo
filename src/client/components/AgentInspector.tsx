import React, { useEffect } from 'react';
import { Fingerprint, LockKeyhole, ShieldAlert, X } from 'lucide-react';
import type { AgentProfile } from '../../shared/types.js';
import { StatusBadge } from './StatusBadge.js';

interface AgentInspectorProps {
  agent: AgentProfile;
  onClose: () => void;
}

export function AgentInspector({ agent, onClose }: AgentInspectorProps) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <section
      className="panel inspector-panel"
      aria-labelledby="agent-inspector-heading"
      data-testid="agent-inspector"
    >
      <div className="panel-head" style={{ marginBlockEnd: '8px' }}>
        <div className="panel-title-wrap">
          {agent.isAttacker ? (
            <ShieldAlert size={15} aria-hidden="true" style={{ color: 'var(--danger)' }} />
          ) : (
            <Fingerprint size={15} aria-hidden="true" style={{ color: 'var(--text-secondary)' }} />
          )}
          <h2 id="agent-inspector-heading">{agent.displayName}</h2>
        </div>

        <button
          type="button"
          className="btn btn-xs btn-ghost"
          aria-label="Close agent inspector"
          onClick={onClose}
        >
          <X size={13} aria-hidden="true" />
          <span>Close</span>
        </button>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBlockEnd: '10px' }}>
        {agent.isFrozen ? (
          <StatusBadge tone="danger" label="Frozen by human control" icon="frozen" />
        ) : (
          <StatusBadge
            tone={agent.availability === 'available' ? 'verified' : 'warning'}
            label={agent.availability}
          />
        )}
        {agent.isAttacker && <StatusBadge tone="danger" label="Sandbox attacker" />}
        <StatusBadge tone="neutral" label={`Rep ${agent.reputation} / 100`} />
        <StatusBadge tone="neutral" label={`${agent.completedJobs} completed`} />
      </div>

      <dl className="inspector-dl">
        <dt>Handle</dt>
        <dd className="mono">{agent.handle}</dd>
        <dt>Owner</dt>
        <dd>{agent.ownerAlias}</dd>
        <dt>Role</dt>
        <dd>{agent.roleType}</dd>
        <dt>Capabilities</dt>
        <dd className="mono">{agent.capabilities.join(', ')}</dd>
        <dt>Permitted</dt>
        <dd className="mono">{agent.permittedActions.join(', ')}</dd>
        <dt>Ed25519 Key</dt>
        <dd className="mono">{agent.keyFingerprint}</dd>
      </dl>

      {agent.isFrozen && (
        <div className="subtle-text" style={{ display: 'flex', alignItems: 'center', gap: '6px', color: 'var(--danger)', marginBlockEnd: '8px' }}>
          <LockKeyhole size={13} aria-hidden="true" />
          <span>Use Unfreeze on the topology card to restore discovery eligibility.</span>
        </div>
      )}

      <details className="disclosure" open>
        <summary>Reputation history ({agent.recentHistory.length})</summary>
        <div className="disclosure-body">
          {agent.recentHistory.length === 0 ? (
            <p style={{ margin: 0 }} className="subtle-text">
              No recorded reputation deltas yet (default baseline: 50).
            </p>
          ) : (
            <ul className="inspector-history-list">
              {agent.recentHistory.map((h) => {
                const isSeeded = h.runId === null && h.reason.toLowerCase().includes('seeded');
                return (
                  <li key={h.id}>
                    <div className="inspector-history-top">
                      <span className="mono">
                        {h.scoreBefore} → {h.scoreAfter} (
                        {h.delta >= 0 ? `+${h.delta}` : h.delta})
                      </span>
                      <span className="subtle-text">
                        {isSeeded ? 'Seeded history' : 'Live run'}
                      </span>
                    </div>
                    <div className="subtle-text">{h.reason}</div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </details>
    </section>
  );
}
