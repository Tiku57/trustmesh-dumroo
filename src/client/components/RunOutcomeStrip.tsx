import React from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  ExternalLink,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';
import { formatCents } from '../../shared/ledgerFixture.js';
import type { EvidenceEvent, RunSummary } from '../../shared/types.js';
import { presentActiveRun } from '../lib/scenarioPresentation.js';
import { StatusBadge } from './StatusBadge.js';

interface RunOutcomeStripProps {
  run: RunSummary;
  events: EvidenceEvent[];
  onViewEvidence: (eventId: number | null) => void;
}

function asNumber(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function asString(v: unknown): string | null {
  return typeof v === 'string' && v.trim().length > 0 ? v : null;
}

export function RunOutcomeStrip({ run, events, onViewEvidence }: RunOutcomeStripProps) {
  if (!run.resultCard || run.status === 'running' || run.status === 'paused') {
    return null;
  }

  const card = run.resultCard;
  const details = card.details ?? {};
  const verdict = presentActiveRun(run, events);

  const failedObservedCents = asNumber(details.failedObservedCents);
  const failedExpectedCents = asNumber(details.failedExpectedCents);
  const recoveredNetCents = asNumber(details.recoveredNetCents);
  const recoveredAnalyst = asString(details.recoveredAnalyst);
  const rejectedCount = asNumber(details.rejectedCount);
  const acceptedCount = asNumber(details.acceptedCount);
  const controlVerified = typeof details.controlVerified === 'boolean' ? details.controlVerified : null;
  const attackCode = asString(details.attackCode);

  const attackerDelta =
    card.attackerScoreBefore !== null && card.attackerScoreAfter !== null
      ? card.attackerScoreAfter - card.attackerScoreBefore
      : null;
  const victimDelta =
    card.victimScoreBefore !== null && card.victimScoreAfter !== null
      ? card.victimScoreAfter - card.victimScoreBefore
      : null;

  const renderLeadingIcon = () => {
    if (verdict.isDefenseFailed || verdict.primaryTone === 'danger') {
      return <ShieldX size={16} aria-hidden="true" style={{ color: 'var(--danger)', flexShrink: 0 }} />;
    }
    if (verdict.primaryTone === 'warning') {
      return <ShieldAlert size={16} aria-hidden="true" style={{ color: 'var(--warning)', flexShrink: 0 }} />;
    }
    return <ShieldCheck size={16} aria-hidden="true" style={{ color: 'var(--verified)', flexShrink: 0 }} />;
  };

  const renderStructuredMetrics = () => {
    // Critical defense failure — show exact headline cleanly
    if (verdict.isDefenseFailed) {
      return (
        <span className="strip-fact" style={{ color: 'var(--danger)', fontWeight: 500 }}>
          {card.headline}
        </span>
      );
    }

    // Bad work blocked (with or without recovery)
    if (verdict.isBadWorkCaught) {
      return (
        <div className="strip-facts">
          {failedObservedCents !== null && failedExpectedCents !== null && (
            <span className="strip-chip mono">
              <span style={{ color: 'var(--danger)' }}>{formatCents(failedObservedCents)}</span>
              {' submitted → '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {formatCents(failedExpectedCents)}
              </strong>
              {' expected'}
            </span>
          )}
          {card.attackerName &&
            card.attackerScoreBefore !== null &&
            card.attackerScoreAfter !== null &&
            attackerDelta !== null && (
              <span className="strip-chip mono" style={{ color: 'var(--danger)' }}>
                <ArrowDownRight size={13} aria-hidden="true" />
                {card.attackerName.split(' (')[0]} {card.attackerScoreBefore} → {card.attackerScoreAfter} (
                {attackerDelta >= 0 ? `+${attackerDelta}` : attackerDelta})
              </span>
            )}
          {verdict.defenseStatus === 'passed_with_recovery' && recoveredNetCents !== null && (
            <span className="strip-chip strip-chip-verified mono">
              <CheckCircle2 size={13} aria-hidden="true" />
              Recovered {formatCents(recoveredNetCents)}
              {recoveredAnalyst ? ` · ${recoveredAnalyst}` : ''}
            </span>
          )}
        </div>
      );
    }

    // Normal verified report
    if (card.scenario === 'verified_report' && card.outcome === 'verified' && run.finalReport) {
      return (
        <div className="strip-facts">
          <span className="strip-chip strip-chip-verified mono">
            <strong>{formatCents(run.finalReport.netRevenueCents)}</strong> net
          </span>
          <span className="strip-chip">
            Top: <strong style={{ color: 'var(--text-primary)' }}>{run.finalReport.topRegion}</strong>
          </span>
          <span className="strip-chip mono">
            {run.finalReport.validRowCount} valid · {run.finalReport.excludedRowCount} excluded
          </span>
          {victimDelta !== null && card.victimName && (
            <span className="strip-chip mono" style={{ color: 'var(--verified)' }}>
              <ArrowUpRight size={13} aria-hidden="true" />
              {card.victimName.split(' (')[0]} {victimDelta >= 0 ? `+${victimDelta}` : victimDelta}
            </span>
          )}
        </div>
      );
    }

    // Impersonation passed
    if (card.scenario === 'impersonation' && verdict.defenseStatus === 'passed') {
      return (
        <div className="strip-facts">
          <span className="strip-chip">
            Spoof rejected{attackCode ? ` (${attackCode.replace(/_/g, ' ')})` : ''}
          </span>
          {controlVerified === false && (
            <span className="strip-chip">Control failed</span>
          )}
          {victimDelta !== null && (
            <span className="strip-chip mono">
              Victim delta {victimDelta >= 0 ? `+${victimDelta}` : victimDelta}
            </span>
          )}
        </div>
      );
    }

    // Fake reviews passed
    if (card.scenario === 'fake_reviews' && verdict.defenseStatus === 'passed') {
      return (
        <div className="strip-facts">
          {rejectedCount !== null && (
            <span className="strip-chip mono">{rejectedCount} invalid rejected</span>
          )}
          {acceptedCount !== null && (
            <span className="strip-chip strip-chip-verified mono">
              {acceptedCount} valid control
            </span>
          )}
          <span className="strip-chip mono">
            Target delta {attackerDelta !== null ? (attackerDelta >= 0 ? `+${attackerDelta}` : attackerDelta) : '+0'}
          </span>
        </div>
      );
    }

    // Unsupported question, prerequisite failed, inconclusive, stopped, interrupted, or generic rejected
    return <span className="strip-fact">{card.headline}</span>;
  };

  return (
    <section
      className={`outcome-strip ${verdict.panelTone}${verdict.isDefenseFailed ? ' is-critical' : ''}`}
      aria-label="Latest run verdict summary"
      data-testid="run-outcome-strip"
    >
      <div className="outcome-strip-left">
        {renderLeadingIcon()}
        <div className="outcome-strip-badges">
          <StatusBadge
            tone={verdict.primaryTone}
            label={verdict.primaryLabel}
            icon={verdict.primaryIcon}
          />
          {verdict.secondaryLabel && verdict.secondaryTone && (
            <StatusBadge
              tone={verdict.secondaryTone}
              label={verdict.secondaryLabel}
              icon={verdict.secondaryIcon}
            />
          )}
        </div>
        {renderStructuredMetrics()}
      </div>

      <button
        type="button"
        className="btn btn-xs btn-ghost"
        onClick={() => onViewEvidence(card.evidenceEventId)}
      >
        <ExternalLink size={12} aria-hidden="true" />
        <span>View evidence</span>
      </button>
    </section>
  );
}
