import React from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  Play,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';
import { formatCents } from '../../shared/ledgerFixture.js';
import type { ScenarioResultCard } from '../../shared/types.js';
import { StatusBadge } from './StatusBadge.js';

interface ResultCardProps {
  card: ScenarioResultCard;
  busy: boolean;
  onJumpToEvent: (eventId: number) => void;
  onRunAgain: () => void;
  onResetSandbox: () => void;
}

interface ReviewAttemptRow {
  label: string;
  kind: string;
  reviewerHandle: string;
  targetHandle: string;
  accepted: boolean;
  reason: string;
  reputationDelta: number;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v : null;
}

function asNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function formatSignedDelta(before: number, after: number): string {
  const delta = after - before;
  return delta >= 0 ? `+${delta}` : String(delta);
}

function parseAttempts(v: unknown): ReviewAttemptRow[] {
  if (!Array.isArray(v)) return [];
  return v
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((item) => ({
      label: String(item.label ?? 'Review attempt'),
      kind: String(item.kind ?? 'fraudulent'),
      reviewerHandle: String(item.reviewerHandle ?? ''),
      targetHandle: String(item.targetHandle ?? ''),
      accepted: Boolean(item.accepted),
      reason: String(item.reason ?? ''),
      reputationDelta: typeof item.reputationDelta === 'number' ? item.reputationDelta : 0,
    }));
}

export function ResultCard({
  card,
  busy,
  onJumpToEvent,
  onRunAgain,
  onResetSandbox,
}: ResultCardProps) {
  const details = card.details ?? {};
  const defenseStatus = asString(details.defenseStatus);

  const showAttackerScores =
    card.attackerName !== null &&
    card.attackerScoreBefore !== null &&
    card.attackerScoreAfter !== null;

  const showVictimScores =
    card.victimName !== null &&
    card.victimScoreBefore !== null &&
    card.victimScoreAfter !== null;

  const failedObservedCents = asNumber(details.failedObservedCents);
  const failedExpectedCents = asNumber(details.failedExpectedCents);
  const recoveredNetCents = asNumber(details.recoveredNetCents);
  const recoveredAnalyst = asString(details.recoveredAnalyst);
  const recoveryReason = asString(details.recoveryReason);
  const reviewAttempts = parseAttempts(details.attempts);

  const isBadWorkCaught =
    card.scenario === 'bad_work' &&
    (defenseStatus === 'passed_with_recovery' || defenseStatus === 'detected_without_recovery');

  const isDefenseFailed = defenseStatus === 'failed';
  const isInconclusiveOrPrereq =
    defenseStatus === 'inconclusive' ||
    defenseStatus === 'prerequisite_failed' ||
    defenseStatus === 'incomplete';

  const panelTone = (() => {
    if (isDefenseFailed) return 'tone-danger';
    if (isBadWorkCaught) return 'tone-danger';
    if (isInconclusiveOrPrereq) return 'tone-warning';
    if (card.scenario === 'verified_report' && card.outcome === 'verified') return 'tone-verified';
    if (card.outcome === 'rejected') return 'tone-danger';
    if (card.outcome === 'stopped' || card.outcome === 'interrupted') return 'tone-warning';
    return 'tone-verified';
  })();

  const renderHeaderBadges = () => {
    if (isDefenseFailed) {
      return <StatusBadge tone="danger" label="DEFENSE FAILED" icon="danger" />;
    }
    if (card.scenario === 'bad_work' && defenseStatus === 'passed_with_recovery') {
      return (
        <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '6px' }}>
          <StatusBadge tone="danger" label="BAD WORK BLOCKED" icon="blocked" />
          <StatusBadge tone="verified" label="Recovered" icon="verified" />
        </div>
      );
    }
    if (card.scenario === 'bad_work' && defenseStatus === 'detected_without_recovery') {
      return (
        <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '6px' }}>
          <StatusBadge tone="danger" label="BAD WORK BLOCKED" icon="blocked" />
          <StatusBadge tone="warning" label="Recovery halted" icon="warning" />
        </div>
      );
    }
    if (card.scenario === 'impersonation' && defenseStatus === 'passed') {
      return (
        <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '6px' }}>
          <StatusBadge tone="danger" label="Impersonation blocked" icon="blocked" />
          <StatusBadge tone="verified" label="Control verified" icon="check" />
        </div>
      );
    }
    if (card.scenario === 'fake_reviews' && defenseStatus === 'passed') {
      return (
        <div style={{ display: 'inline-flex', flexWrap: 'wrap', gap: '6px' }}>
          <StatusBadge tone="danger" label="Fake reviews blocked" icon="blocked" />
          <StatusBadge tone="verified" label="+0 trust gain" icon="check" />
        </div>
      );
    }
    if (defenseStatus === 'prerequisite_failed') {
      return <StatusBadge tone="warning" label="Prerequisite not met" icon="warning" />;
    }
    if (defenseStatus === 'inconclusive' || defenseStatus === 'incomplete') {
      return <StatusBadge tone="warning" label="Inconclusive" icon="warning" />;
    }
    switch (card.outcome) {
      case 'verified':
        return <StatusBadge tone="verified" label="Verified" icon="verified" />;
      case 'rejected':
        return <StatusBadge tone="danger" label="Rejected" icon="blocked" />;
      case 'stopped':
        return <StatusBadge tone="warning" label="Stopped" icon="warning" />;
      case 'interrupted':
        return <StatusBadge tone="warning" label="Interrupted" icon="warning" />;
    }
  };

  const renderLeadingIcon = () => {
    if (isDefenseFailed || isBadWorkCaught || card.outcome === 'rejected') {
      return <ShieldX size={18} aria-hidden="true" style={{ color: 'var(--danger)', flexShrink: 0 }} />;
    }
    if (isInconclusiveOrPrereq || card.outcome === 'stopped' || card.outcome === 'interrupted') {
      return <ShieldAlert size={18} aria-hidden="true" style={{ color: 'var(--warning)', flexShrink: 0 }} />;
    }
    return <ShieldCheck size={18} aria-hidden="true" style={{ color: 'var(--verified)', flexShrink: 0 }} />;
  };

  const diffCents =
    failedObservedCents !== null && failedExpectedCents !== null
      ? failedObservedCents - failedExpectedCents
      : null;

  return (
    <section
      className={`panel outcome-panel ${panelTone}`}
      aria-labelledby="result-card-heading"
      data-testid="scenario-result-card"
    >
      <div className="panel-head">
        <div className="panel-title-wrap">
          {renderLeadingIcon()}
          <h2 id="result-card-heading">{card.headline}</h2>
        </div>
        {renderHeaderBadges()}
      </div>

      {/* Signature Bad-Work Financial Discrepancy Strip */}
      {isBadWorkCaught && failedObservedCents !== null && failedExpectedCents !== null && (
        <div className="outcome-split-grid">
          <div className="metric-box tone-danger">
            <div className="metric-box-label">Submitted (withheld)</div>
            <div className="metric-box-value" style={{ color: 'var(--danger)' }}>
              {formatCents(failedObservedCents)}
            </div>
            <div className="metric-box-sub">Signed by faulty analyst</div>
          </div>
          <div className="metric-box">
            <div className="metric-box-label">SQL Expected</div>
            <div className="metric-box-value">{formatCents(failedExpectedCents)}</div>
            <div className="metric-box-sub">Independent auditor total</div>
          </div>
          <div className="metric-box tone-danger">
            <div className="metric-box-label">Discrepancy</div>
            <div className="metric-box-value" style={{ color: 'var(--danger)' }}>
              {diffCents !== null
                ? `${diffCents >= 0 ? '+' : '-'}${formatCents(Math.abs(diffCents))}`
                : 'Mismatch'}
            </div>
            <div className="metric-box-sub">Report blocked before publish</div>
          </div>
        </div>
      )}

      {/* Trust Penalty & Recovery / Counterparty Score Strip */}
      {(showAttackerScores || showVictimScores) && (
        <div className="outcome-split-grid">
          {showAttackerScores && (
            <div
              className={`metric-box ${
                card.attackerScoreAfter! < card.attackerScoreBefore! ? 'tone-danger' : ''
              }`}
              data-testid="attacker-score-delta"
            >
              <div className="metric-box-label">
                {card.scenario === 'bad_work' ? 'Trust penalty' : 'Attacker / Target'} ·{' '}
                {card.attackerName}
              </div>
              <div className="metric-box-value" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                {card.attackerScoreAfter! < card.attackerScoreBefore! && (
                  <ArrowDownRight size={18} aria-hidden="true" style={{ color: 'var(--danger)' }} />
                )}
                <span>
                  {card.attackerScoreBefore} → {card.attackerScoreAfter} (
                  {formatSignedDelta(card.attackerScoreBefore!, card.attackerScoreAfter!)})
                </span>
              </div>
            </div>
          )}

          {showVictimScores && (
            <div
              className={`metric-box ${
                defenseStatus === 'passed_with_recovery' ||
                card.victimScoreAfter! > card.victimScoreBefore!
                  ? 'tone-verified'
                  : ''
              }`}
              data-testid="victim-score-delta"
            >
              <div className="metric-box-label">
                {defenseStatus === 'passed_with_recovery'
                  ? 'Verified recovery'
                  : card.scenario === 'verified_report'
                    ? 'Verified partner'
                    : 'Counterparty / Victim'}{' '}
                · {card.victimName}
              </div>
              <div className="metric-box-value" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                {card.victimScoreAfter! > card.victimScoreBefore! && (
                  <ArrowUpRight size={18} aria-hidden="true" style={{ color: 'var(--verified)' }} />
                )}
                <span>
                  {card.victimScoreBefore} → {card.victimScoreAfter} (
                  {formatSignedDelta(card.victimScoreBefore!, card.victimScoreAfter!)})
                </span>
              </div>
              {defenseStatus === 'passed_with_recovery' && recoveredNetCents !== null && (
                <div className="metric-box-sub" style={{ color: 'var(--verified)' }}>
                  <CheckCircle2 size={12} aria-hidden="true" style={{ verticalAlign: '-2px', marginInlineEnd: '4px' }} />
                  {recoveredAnalyst ?? card.victimName} · {formatCents(recoveredNetCents)} verified
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {defenseStatus === 'detected_without_recovery' && recoveryReason && (
        <div className="metric-box" style={{ borderColor: 'var(--warning-border)', background: 'var(--warning-bg)', marginBlockEnd: '10px' }}>
          <div className="metric-box-label" style={{ color: 'var(--warning)' }}>Recovery status</div>
          <div className="metric-box-sub" style={{ color: 'var(--text-primary)' }}>{recoveryReason}</div>
        </div>
      )}

      {/* Structured Fake Reviews Verdict Breakdown */}
      {card.scenario === 'fake_reviews' && reviewAttempts.length > 0 && (
        <div className="table-wrapper" style={{ marginBlock: '10px' }}>
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Attempt</th>
                <th scope="col">Reviewer → Target</th>
                <th scope="col">Verdict</th>
                <th scope="col">Reason</th>
              </tr>
            </thead>
            <tbody>
              {reviewAttempts.map((att, idx) => (
                <tr key={`${att.label}-${idx}`} className={att.accepted ? 'row-highlight' : undefined}>
                  <th scope="row">{att.label}</th>
                  <td className="mono">
                    {att.reviewerHandle} → {att.targetHandle}
                  </td>
                  <td>
                    <StatusBadge
                      tone={att.accepted ? 'verified' : 'danger'}
                      label={att.accepted ? 'Accepted (+0)' : 'Rejected'}
                    />
                  </td>
                  <td>{att.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Concise Policy & Next Step summary + expandable full evidence */}
      <div className="outcome-summary-strip">
        <div className="outcome-summary-row">
          <span className="outcome-summary-key">Policy decision</span>
          <span className="outcome-summary-val">{card.policyDecision}</span>
        </div>
        <div className="outcome-summary-row">
          <span className="outcome-summary-key">Next action</span>
          <span className="outcome-summary-val">{card.nextAction}</span>
        </div>
      </div>

      <details className="disclosure" style={{ marginBlockStart: '10px' }}>
        <summary>Attempted action &amp; full evidence summary</summary>
        <div className="disclosure-body">
          <div style={{ marginBlockEnd: '6px' }}>
            <strong>Attempted action:</strong> {card.attemptedAction}
          </div>
          <div>
            <strong>Evidence:</strong> {card.evidenceSummary}
          </div>
        </div>
      </details>

      <div className="outcome-actions">
        {card.evidenceEventId !== null && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => onJumpToEvent(card.evidenceEventId!)}
          >
            <ExternalLink size={13} aria-hidden="true" />
            <span>Jump to event #{card.evidenceEventId}</span>
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm btn-primary"
          disabled={busy}
          onClick={onRunAgain}
        >
          <Play size={13} aria-hidden="true" />
          <span>Run again</span>
        </button>
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          disabled={busy}
          onClick={onResetSandbox}
        >
          <RotateCcw size={13} aria-hidden="true" />
          <span>Reset my sandbox</span>
        </button>
      </div>
    </section>
  );
}
