import React from 'react';
import { GitCompareArrows } from 'lucide-react';
import type { NextHireReplay } from '../../shared/types.js';
import { StatusBadge } from './StatusBadge.js';

interface NextHireReplayProps {
  replay: NextHireReplay;
}

export function NextHireReplayPanel({ replay }: NextHireReplayProps) {
  const sortedBefore = [...replay.rows].sort((a, b) => {
    if (a.rankBefore === null && b.rankBefore === null) return a.handle.localeCompare(b.handle);
    if (a.rankBefore === null) return 1;
    if (b.rankBefore === null) return -1;
    return a.rankBefore - b.rankBefore;
  });

  const sortedAfter = [...replay.rows].sort((a, b) => {
    if (a.rankAfter === null && b.rankAfter === null) return a.handle.localeCompare(b.handle);
    if (a.rankAfter === null) return 1;
    if (b.rankAfter === null) return -1;
    return a.rankAfter - b.rankAfter;
  });

  return (
    <section
      className="panel"
      aria-labelledby="replay-heading"
      data-testid="next-hire-replay"
    >
      <div className="panel-head">
        <div className="panel-title-wrap">
          <GitCompareArrows size={16} aria-hidden="true" />
          <h2 id="replay-heading">Why the next hire changed</h2>
        </div>
        <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '6px' }}>
          <StatusBadge tone="neutral" label="Counterfactual replay" />
          <StatusBadge
            tone={replay.winnerChanged ? 'verified' : 'neutral'}
            label={replay.winnerChanged ? 'Next winner changed' : 'Winner unchanged'}
          />
        </div>
      </div>

      <p style={{ margin: '0 0 4px', color: 'var(--text-secondary)', fontSize: '13.5px' }}>
        {replay.explanation}
      </p>
      <p className="subtle-text" style={{ margin: 0 }}>
        {replay.poolNote}
      </p>

      {/* Side-by-Side Before vs After Ranking Comparison */}
      <div className="replay-columns">
        <div className="replay-col">
          <div className="replay-col-title">Before audit (identical pool)</div>
          <ol className="replay-rank-list">
            {sortedBefore.map((row) => {
              const wasWinner = row.handle === replay.beforeWinnerHandle && row.eligible;
              return (
                <li
                  key={`before-${row.agentId}`}
                  className={`replay-rank-row${wasWinner ? ' is-winner' : ''}`}
                >
                  <div style={{ minInlineSize: 0 }}>
                    <span className="mono" style={{ color: 'var(--text-muted)', marginInlineEnd: '6px' }}>
                      {row.eligible && row.rankBefore !== null ? `${row.rankBefore}.` : '—'}
                    </span>
                    <strong style={{ color: 'var(--text-primary)' }}>{row.displayName}</strong>{' '}
                    <span className="subtle-text mono">({row.handle})</span>
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                    {!row.eligible && <span className="subtle-text">{row.availability}</span>}
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {row.reputationBefore}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="replay-col">
          <div className="replay-col-title">After audit (updated reputation)</div>
          <ol className="replay-rank-list">
            {sortedAfter.map((row) => {
              const isNewWinner = row.handle === replay.afterWinnerHandle && row.eligible;
              const dropped = row.reputationDelta < 0;
              return (
                <li
                  key={`after-${row.agentId}`}
                  className={`replay-rank-row${
                    isNewWinner ? ' is-winner' : dropped ? ' is-dropped' : ''
                  }`}
                >
                  <div style={{ minInlineSize: 0 }}>
                    <span className="mono" style={{ color: 'var(--text-muted)', marginInlineEnd: '6px' }}>
                      {row.eligible && row.rankAfter !== null ? `${row.rankAfter}.` : '—'}
                    </span>
                    <strong style={{ color: 'var(--text-primary)' }}>{row.displayName}</strong>{' '}
                    <span className="subtle-text mono">({row.handle})</span>
                    {isNewWinner && (
                      <span style={{ marginInlineStart: '6px' }}>
                        <StatusBadge tone="verified" label="Next winner" />
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                    {row.reputationDelta !== 0 && (
                      <span
                        className={`delta-chip ${row.reputationDelta > 0 ? 'delta-pos' : 'delta-neg'}`}
                      >
                        {row.reputationDelta > 0
                          ? `+${row.reputationDelta}`
                          : row.reputationDelta}
                      </span>
                    )}
                    <span className="mono" style={{ fontWeight: 600 }}>
                      {row.reputationAfter}
                    </span>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>

      <details className="disclosure">
        <summary>Full controlled candidate pool table ({replay.rows.length} candidates)</summary>
        <div className="disclosure-body">
          <div className="table-wrapper" tabIndex={0} role="region" aria-label="Counterfactual replay candidate pool">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">Candidate</th>
                  <th scope="col">Availability (held constant)</th>
                  <th scope="col">Reputation</th>
                  <th scope="col">Delta</th>
                  <th scope="col">Rank</th>
                </tr>
              </thead>
              <tbody>
                {replay.rows.map((row) => {
                  const isNewWinner = row.handle === replay.afterWinnerHandle && row.eligible;
                  return (
                    <tr key={row.agentId} className={isNewWinner ? 'row-highlight' : undefined}>
                      <th scope="row">
                        {row.displayName} <span className="subtle-text mono">({row.handle})</span>
                      </th>
                      <td>{row.availability}</td>
                      <td className="mono">
                        {row.reputationBefore} → {row.reputationAfter}
                      </td>
                      <td className="mono">
                        {row.reputationDelta > 0 ? `+${row.reputationDelta}` : row.reputationDelta}
                      </td>
                      <td className="mono">
                        {row.eligible
                          ? `#${row.rankBefore ?? '—'} → #${row.rankAfter ?? '—'}`
                          : 'Excluded (unavailable)'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </details>
    </section>
  );
}
