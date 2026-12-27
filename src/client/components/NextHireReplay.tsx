import React from 'react';
import type { NextHireReplay } from '../../shared/types.js';

interface NextHireReplayProps {
  replay: NextHireReplay;
}

export function NextHireReplayPanel({ replay }: NextHireReplayProps) {
  return (
    <section
      className="panel"
      aria-labelledby="replay-heading"
      data-testid="next-hire-replay"
    >
      <div className="panel-header">
        <h2 id="replay-heading">Why the next hire changed</h2>
        <span className="status-pill status-neutral">Counterfactual replay</span>
      </div>

      <p style={{ marginBlockStart: 0 }}>{replay.explanation}</p>
      <p className="control-hint" style={{ marginBlockStart: 0 }}>
        {replay.poolNote}
      </p>

      <div className="table-wrapper" tabIndex={0} role="region" aria-labelledby="replay-table-caption">
        <table className="data-table">
          <caption id="replay-table-caption">
            Identical pre-failure candidate pool ranked before vs. after reputation update
          </caption>
          <thead>
            <tr>
              <th scope="col">Candidate</th>
              <th scope="col">Availability (held constant)</th>
              <th scope="col">Reputation before → after</th>
              <th scope="col">Delta</th>
              <th scope="col">Rank before → after</th>
            </tr>
          </thead>
          <tbody>
            {replay.rows.map((row) => {
              const isNewWinner = row.handle === replay.afterWinnerHandle && row.eligible;
              return (
                <tr key={row.agentId} className={isNewWinner ? 'row-highlight' : undefined}>
                  <th scope="row">
                    {row.displayName}{' '}
                    <span className="agent-handle">({row.handle})</span>
                    {isNewWinner && (
                      <>
                        {' '}
                        <span className="status-pill status-verified">Next winner</span>
                      </>
                    )}
                  </th>
                  <td>{row.availability}</td>
                  <td>
                    {row.reputationBefore} → {row.reputationAfter}
                  </td>
                  <td>
                    {row.reputationDelta > 0 ? `+${row.reputationDelta}` : row.reputationDelta}
                  </td>
                  <td>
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
    </section>
  );
}
