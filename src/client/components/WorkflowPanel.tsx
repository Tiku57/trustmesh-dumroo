import React, { useState } from 'react';
import { formatCents, type RawLedgerRow } from '../../shared/ledgerFixture.js';
import { POLICY } from '../../shared/policy.js';
import type { GoalSelectionMode, PlanType, RunSummary } from '../../shared/types.js';

interface WorkflowPanelProps {
  editableQuantity: number;
  selectedGoal: GoalSelectionMode;
  goalText: string;
  onGoalDraftChange: (nextGoal: GoalSelectionMode, nextText: string) => void;
  inclusionRules: readonly string[];
  ledgerPreview: RawLedgerRow[];
  activeRun: RunSummary | null;
  busy: boolean;
  onSaveAndRun: (params: {
    editableQuantity: number;
    selectedGoal: GoalSelectionMode;
    goalText: string;
  }) => void;
}

const PRESET_GOALS: Record<PlanType, string> = {
  regional_net_revenue: 'Compute net revenue by region and identify the top region.',
  refund_impact_by_region: 'Analyze refund impact and net vs gross revenue by region.',
};

export function WorkflowPanel({
  editableQuantity,
  selectedGoal,
  goalText,
  onGoalDraftChange,
  inclusionRules,
  ledgerPreview,
  activeRun,
  busy,
  onSaveAndRun,
}: WorkflowPanelProps) {
  const [qtyInput, setQtyInput] = useState(String(editableQuantity));
  const [goalChoice, setGoalChoice] = useState<GoalSelectionMode>(selectedGoal);
  const [questionText, setQuestionText] = useState(goalText);
  const [qtyError, setQtyError] = useState<string | null>(null);

  // Sync local input when sandbox resets externally
  React.useEffect(() => {
    setQtyInput(String(editableQuantity));
  }, [editableQuantity]);

  React.useEffect(() => {
    setGoalChoice(selectedGoal);
  }, [selectedGoal]);

  React.useEffect(() => {
    setQuestionText(goalText);
  }, [goalText]);

  const validateQuantity = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) {
      setQtyError(`Enter a whole number between ${POLICY.MIN_EDITABLE_QUANTITY} and ${POLICY.MAX_EDITABLE_QUANTITY}.`);
      return null;
    }
    const n = Number(trimmed);
    if (n < POLICY.MIN_EDITABLE_QUANTITY || n > POLICY.MAX_EDITABLE_QUANTITY) {
      setQtyError(`Quantity must be between ${POLICY.MIN_EDITABLE_QUANTITY} and ${POLICY.MAX_EDITABLE_QUANTITY}.`);
      return null;
    }
    setQtyError(null);
    return n;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validQty = validateQuantity(qtyInput);
    if (validQty === null) return;
    onSaveAndRun({
      editableQuantity: validQty,
      selectedGoal: goalChoice,
      goalText:
        questionText.trim() ||
        (goalChoice === 'auto' ? PRESET_GOALS.regional_net_revenue : PRESET_GOALS[goalChoice]),
    });
  };

  const rowsToShow = activeRun?.inputLedger ?? ledgerPreview;

  return (
    <>
      <section className="panel" aria-labelledby="ledger-heading">
        <div className="panel-header">
          <h2 id="ledger-heading">Synthetic sales ledger &amp; task input</h2>
          <span className="control-hint">Synthetic fixture only · No file uploads</span>
        </div>

        <form className="controls-form" onSubmit={handleSubmit} aria-labelledby="ledger-heading">
          <div className="form-field">
            <label htmlFor="ord-101-qty">Editable ORD-101 quantity</label>
            <span id="ord-101-qty-hint" className="field-hint">
              Unit price $15.00 · Try changing 2 to 4 to flip top region
            </span>
            <input
              id="ord-101-qty"
              name="editableQuantity"
              type="text"
              inputMode="numeric"
              pattern="[0-9]+"
              required
              value={qtyInput}
              aria-invalid={qtyError ? 'true' : undefined}
              aria-describedby={qtyError ? 'ord-101-qty-error ord-101-qty-hint' : 'ord-101-qty-hint'}
              onChange={(e) => {
                setQtyInput(e.target.value);
                if (qtyError) setQtyError(null);
              }}
              onBlur={() => validateQuantity(qtyInput)}
            />
            {qtyError && (
              <span id="ord-101-qty-error" className="field-error" role="alert">
                {qtyError}
              </span>
            )}
          </div>

          <div className="form-field">
            <label htmlFor="report-plan-select">Business goal plan</label>
            <span id="report-plan-hint" className="field-hint">
              {goalChoice === 'auto'
                ? 'Steward interprets the typed question below into a validated plan'
                : 'Explicit dropdown plan is authoritative over free-text wording'}
            </span>
            <select
              id="report-plan-select"
              name="selectedGoal"
              aria-describedby="report-plan-hint"
              value={goalChoice}
              onChange={(e) => {
                const next = e.target.value as GoalSelectionMode;
                const nextText = next !== 'auto' ? PRESET_GOALS[next] : questionText;
                setGoalChoice(next);
                setQuestionText(nextText);
                onGoalDraftChange(next, nextText);
              }}
            >
              <option value="auto">Interpret from question (Steward)</option>
              <option value="regional_net_revenue">Explicit: Net revenue by region &amp; top region</option>
              <option value="refund_impact_by_region">Explicit: Refund impact &amp; net vs gross by region</option>
            </select>
          </div>

          <div className="form-field form-field-wide">
            <label htmlFor="goal-question">Short synthetic question</label>
            <span id="goal-question-hint" className="field-hint">
              Editing this text switches plan mode to Steward interpretation (no personal data)
            </span>
            <input
              id="goal-question"
              name="goalText"
              type="text"
              maxLength={POLICY.MAX_GOAL_LENGTH}
              aria-describedby="goal-question-hint"
              value={questionText}
              onChange={(e) => {
                setQuestionText(e.target.value);
                setGoalChoice('auto');
                onGoalDraftChange('auto', e.target.value);
              }}
            />
          </div>

          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Apply &amp; run verified report
            </button>
          </div>
        </form>

        <div className="table-wrapper" tabIndex={0} role="region" aria-labelledby="ledger-table-caption">
          <table className="data-table">
            <caption id="ledger-table-caption">
              Bundled synthetic sales rows (includes 1 duplicate and 1 invalid row)
            </caption>
            <thead>
              <tr>
                <th scope="col">Row</th>
                <th scope="col">Order ID</th>
                <th scope="col">Region</th>
                <th scope="col">Qty</th>
                <th scope="col">Unit price</th>
                <th scope="col">Refund</th>
                <th scope="col">Expected rule outcome</th>
              </tr>
            </thead>
            <tbody>
              {rowsToShow.map((row) => {
                const isExcludedPreview = row.rowIndex >= 5;
                return (
                  <tr
                    key={`${row.rowIndex}-${row.orderId}`}
                    className={isExcludedPreview ? 'row-excluded' : row.editable ? 'row-highlight' : undefined}
                  >
                    <td>#{row.rowIndex}</td>
                    <th scope="row" className="mono">{row.orderId}</th>
                    <td>{row.region}</td>
                    <td>{row.quantity}</td>
                    <td>{formatCents(row.unitPriceCents)}</td>
                    <td>{formatCents(row.refundCents)}</td>
                    <td>{row.note ?? (isExcludedPreview ? 'Excluded' : 'Included')}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <details className="disclosure" style={{ marginBlockStart: '0.65rem' }}>
          <summary>Published ledger inclusion rules ({inclusionRules.length})</summary>
          <div className="disclosure-body">
            <ol style={{ margin: 0, paddingInlineStart: '1.2rem' }}>
              {inclusionRules.map((rule) => (
                <li key={rule}>{rule}</li>
              ))}
            </ol>
          </div>
        </details>
      </section>

      {activeRun && (
        <section className="panel" aria-labelledby="run-details-heading">
          <div className="panel-header">
            <h2 id="run-details-heading">
              Latest run: discovery, signed handoffs &amp; verification
            </h2>
            <span className={`status-pill status-${activeRun.status}`}>
              {activeRun.status}
            </span>
          </div>

          {activeRun.plan && (
            <div
              className="result-field"
              style={{ marginBlockEnd: '0.85rem' }}
              data-testid="steward-plan-summary"
            >
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: '0.4rem',
                  marginBlockEnd: '0.35rem',
                }}
              >
                <strong>Steward planning decision</strong>
                <span className="status-pill status-neutral">
                  {activeRun.plan.mode === 'llm' ? 'Live AI planning' : 'Deterministic mode'} ·{' '}
                  {activeRun.plan.provider}
                </span>
              </div>
              <div style={{ fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
                <div>
                  <strong>Interpreted goal:</strong> {activeRun.plan.interpretedGoal}
                </div>
                <div>
                  <strong>Executed plan:</strong>{' '}
                  <span className="mono">{activeRun.plan.planType ?? 'none (unsupported)'}</span> —{' '}
                  {activeRun.plan.metricLabel} (
                  {activeRun.plan.selectionSource === 'explicit_dropdown'
                    ? 'explicit dropdown selection'
                    : 'interpreted from typed question'}
                  )
                </div>
                <div className="control-hint">{activeRun.plan.providerNote}</div>
                {!activeRun.plan.supported && activeRun.plan.unsupportedReason && (
                  <div className="field-error" style={{ marginBlockStart: '0.25rem' }}>
                    {activeRun.plan.unsupportedReason}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Published Verified Report */}
          {activeRun.finalReport && (
            <div style={{ marginBlockEnd: '0.9rem' }} data-testid="verified-report-section">
              <h3>Published verified sales report</h3>
              <div className="kpi-strip">
                <div className="kpi-card">
                  <div className="kpi-label">Net revenue</div>
                  <div className="kpi-value" data-testid="verified-net-revenue">
                    {formatCents(activeRun.finalReport.netRevenueCents)}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Gross / Refunds</div>
                  <div className="kpi-value">
                    {formatCents(activeRun.finalReport.grossRevenueCents)} /{' '}
                    {formatCents(activeRun.finalReport.totalRefundsCents)}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Top region</div>
                  <div className="kpi-value" data-testid="verified-top-region">
                    {activeRun.finalReport.topRegion}
                  </div>
                </div>
                <div className="kpi-card">
                  <div className="kpi-label">Rows valid / excluded</div>
                  <div className="kpi-value">
                    {activeRun.finalReport.validRowCount} / {activeRun.finalReport.excludedRowCount}
                  </div>
                </div>
              </div>

              <div style={{ marginBlock: '0.55rem' }} data-testid="verified-financial-summary">
                <p style={{ marginBlock: '0 0.35rem' }}>
                  <span className="status-pill status-verified">
                    Verified · deterministic from SQL numbers
                  </span>{' '}
                  {activeRun.finalReport.narrative}
                </p>
                {activeRun.finalReport.aiCommentary &&
                  activeRun.finalReport.aiCommentaryMode === 'llm_qualitative' && (
                    <div
                      className="result-field"
                      style={{ marginBlockStart: '0.45rem' }}
                      data-testid="optional-ai-commentary"
                    >
                      <div style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-muted)' }}>
                        Optional AI commentary (unverified qualitative note ·{' '}
                        {activeRun.finalReport.aiCommentaryProvider ?? 'LLM'})
                      </div>
                      <p style={{ margin: '0.2rem 0 0', fontSize: '0.85rem' }}>
                        {activeRun.finalReport.aiCommentary}
                      </p>
                    </div>
                  )}
                {activeRun.finalReport.aiCommentaryMode === 'rejected_fallback' &&
                  activeRun.finalReport.aiCommentaryNote && (
                    <p className="control-hint" style={{ margin: '0.25rem 0 0' }}>
                      {activeRun.finalReport.aiCommentaryNote}
                    </p>
                  )}
              </div>

              <div className="table-wrapper" tabIndex={0} role="region" aria-labelledby="region-breakdown-caption">
                <table className="data-table">
                  <caption id="region-breakdown-caption">
                    Auditor-verified regional breakdown (PostgreSQL SQL matched TypeScript)
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Region</th>
                      <th scope="col">Valid orders</th>
                      <th scope="col">Gross</th>
                      <th scope="col">Refunds</th>
                      <th scope="col">Net revenue</th>
                      <th scope="col">Refund rate</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activeRun.finalReport.byRegion.map((reg) => (
                      <tr key={reg.region}>
                        <th scope="row">{reg.region}</th>
                        <td>{reg.orderCount}</td>
                        <td>{formatCents(reg.grossCents)}</td>
                        <td>{formatCents(reg.refundCents)}</td>
                        <td><strong>{formatCents(reg.netCents)}</strong></td>
                        <td>{reg.refundRatePct}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Discovery decisions ("Why selected?") */}
          {activeRun.discoveries.length > 0 && (
            <div style={{ marginBlockEnd: '0.9rem' }}>
              <h3>Dynamic partner discovery</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                {activeRun.discoveries.map((disc, idx) => (
                  <details key={`${disc.stage}-${idx}`} className="disclosure">
                    <summary>
                      Why selected? · {disc.stage} →{' '}
                      {disc.selectedHandle ?? 'No eligible candidate'}
                    </summary>
                    <div className="disclosure-body">
                      <p style={{ marginBlockStart: 0 }}>
                        <strong>Decision:</strong> {disc.reason}
                      </p>
                      <p className="control-hint" style={{ marginBlockStart: 0 }}>
                        <strong>Formula:</strong> <span className="mono">{disc.formula}</span>
                      </p>
                      <div className="table-wrapper" tabIndex={0} role="region" aria-label={`Discovery rankings for ${disc.stage}`}>
                        <table className="data-table">
                          <thead>
                            <tr>
                              <th scope="col">Rank</th>
                              <th scope="col">Agent</th>
                              <th scope="col">Rep / Jobs</th>
                              <th scope="col">Rank score</th>
                              <th scope="col">Eligibility / Exclusions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {disc.candidates.map((cand) => (
                              <tr
                                key={cand.agentId}
                                className={
                                  cand.agentId === disc.selectedAgentId
                                    ? 'row-highlight'
                                    : !cand.eligible
                                      ? 'row-excluded'
                                      : undefined
                                }
                              >
                                <td>{cand.rankPosition ? `#${cand.rankPosition}` : '—'}</td>
                                <th scope="row">
                                  {cand.displayName}{' '}
                                  <span className="agent-handle">({cand.handle})</span>
                                </th>
                                <td>
                                  {cand.reputation} / {cand.completedJobs}
                                </td>
                                <td>{cand.rankScore ?? '—'}</td>
                                <td>
                                  {cand.eligible
                                    ? cand.agentId === disc.selectedAgentId
                                      ? 'Selected #1'
                                      : 'Eligible runner-up'
                                    : cand.exclusionReasons.join('; ')}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </details>
                ))}
              </div>
            </div>
          )}

          {/* Signed handoffs */}
          {activeRun.handoffs.length > 0 && (
            <div>
              <h3>Signed Ed25519 handoffs ({activeRun.handoffs.length})</h3>
              <ol className="handoff-list" data-testid="handoffs-list">
                {activeRun.handoffs.map((h) => (
                  <li
                    key={h.id}
                    className={`handoff-item${h.verified ? '' : ' is-rejected'}`}
                  >
                    <div className="handoff-top">
                      <div>
                        <strong>{h.stage}</strong> · claimed{' '}
                        <span className="mono">{h.claimedSenderHandle}</span> →{' '}
                        <span className="mono">{h.recipientHandle}</span> [{h.action}]
                      </div>
                      <span
                        className={`status-pill ${h.verified ? 'status-verified' : 'status-rejected'}`}
                      >
                        {h.verified ? 'Verified' : 'Rejected'}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                      <div>
                        <strong>Input:</strong> {h.inputSummary} · <strong>Output:</strong>{' '}
                        {h.outputSummary}
                      </div>
                      <div>
                        <strong>Verifier:</strong> {h.verifierReason}
                      </div>
                      <div className="control-hint mono">
                        SHA-256: {h.artifactDigest.slice(0, 16)}… · Nonce: {h.nonce.slice(0, 12)}…
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </section>
      )}
    </>
  );
}
