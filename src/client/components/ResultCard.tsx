import React from 'react';
import type { ScenarioResultCard } from '../../shared/types.js';

interface ResultCardProps {
  card: ScenarioResultCard;
  busy: boolean;
  onJumpToEvent: (eventId: number) => void;
  onRunAgain: () => void;
  onResetSandbox: () => void;
}

function outcomeLabel(outcome: ScenarioResultCard['outcome']): string {
  switch (outcome) {
    case 'verified':
      return 'Verified';
    case 'rejected':
      return 'Rejected';
    case 'stopped':
      return 'Stopped';
    case 'interrupted':
      return 'Interrupted';
  }
}

export function ResultCard({
  card,
  busy,
  onJumpToEvent,
  onRunAgain,
  onResetSandbox,
}: ResultCardProps) {
  const showAttackerScores =
    card.attackerName !== null &&
    card.attackerScoreBefore !== null &&
    card.attackerScoreAfter !== null;

  const showVictimScores =
    card.victimName !== null &&
    card.victimScoreBefore !== null &&
    card.victimScoreAfter !== null;

  return (
    <section
      className={`panel result-card outcome-${card.outcome}`}
      aria-labelledby="result-card-heading"
      data-testid="scenario-result-card"
    >
      <div className="panel-header">
        <h2 id="result-card-heading">{card.headline}</h2>
        <span className={`status-pill status-${card.outcome}`}>
          {outcomeLabel(card.outcome)}
        </span>
      </div>

      <dl className="result-grid">
        <div className="result-field">
          <dt>Attempted action</dt>
          <dd>{card.attemptedAction}</dd>
        </div>
        <div className="result-field">
          <dt>Policy decision</dt>
          <dd>{card.policyDecision}</dd>
        </div>
        <div className="result-field">
          <dt>Evidence</dt>
          <dd>{card.evidenceSummary}</dd>
        </div>
        <div className="result-field">
          <dt>Next action</dt>
          <dd>{card.nextAction}</dd>
        </div>
      </dl>

      {(showAttackerScores || showVictimScores) && (
        <div className="score-row">
          {showAttackerScores && (
            <div className="score-box" data-testid="attacker-score-delta">
              <div className="score-box-label">Attacker score · {card.attackerName}</div>
              <div className="score-box-val">
                {card.attackerScoreBefore} → {card.attackerScoreAfter} (
                {card.attackerScoreAfter! - card.attackerScoreBefore! >= 0 ? '+' : ''}
                {card.attackerScoreAfter! - card.attackerScoreBefore!})
              </div>
            </div>
          )}
          {showVictimScores && (
            <div className="score-box" data-testid="victim-score-delta">
              <div className="score-box-label">Counterparty / Victim score · {card.victimName}</div>
              <div className="score-box-val">
                {card.victimScoreBefore} → {card.victimScoreAfter} (
                {card.victimScoreAfter! - card.victimScoreBefore! >= 0 ? '+' : ''}
                {card.victimScoreAfter! - card.victimScoreBefore!})
              </div>
            </div>
          )}
        </div>
      )}

      <div className="result-actions">
        {card.evidenceEventId !== null && (
          <button
            type="button"
            className="btn btn-subtle btn-sm"
            onClick={() => onJumpToEvent(card.evidenceEventId!)}
          >
            Jump to event #{card.evidenceEventId}
          </button>
        )}
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy}
          onClick={onRunAgain}
        >
          Run again
        </button>
        <button
          type="button"
          className="btn btn-subtle btn-sm"
          disabled={busy}
          onClick={onResetSandbox}
        >
          Reset my sandbox
        </button>
      </div>
    </section>
  );
}
