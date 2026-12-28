import React, { useRef, useState } from 'react';
import {
  Database,
  FileCheck2,
  Fingerprint,
  Play,
  ShieldCheck,
  ShieldX,
  Users,
} from 'lucide-react';
import { formatCents, type RawLedgerRow } from '../../shared/ledgerFixture.js';
import { POLICY } from '../../shared/policy.js';
import type { AgentProfile, GoalSelectionMode, PlanType, RunSummary } from '../../shared/types.js';
import { AgentRoster } from './AgentRoster.js';
import { StatusBadge } from './StatusBadge.js';

interface WorkflowPanelProps {
  editableQuantity: number;
  selectedGoal: GoalSelectionMode;
  goalText: string;
  onGoalDraftChange: (nextGoal: GoalSelectionMode, nextText: string) => void;
  inclusionRules: readonly string[];
  ledgerPreview: RawLedgerRow[];
  activeRun: RunSummary | null;
  agents: AgentProfile[];
  inspectedAgentId: string | null;
  busy: boolean;
  onInspectAgent: (agentId: string, triggerEl: HTMLButtonElement | null) => void;
  onSaveAndRun: (params: {
    editableQuantity: number;
    selectedGoal: GoalSelectionMode;
    goalText: string;
  }) => void;
}

type WorkbenchTab = 'task' | 'handoffs' | 'directory';

const PRESET_GOALS: Record<PlanType, string> = {
  regional_net_revenue: 'Compute net revenue by region and identify the top region.',
  refund_impact_by_region: 'Analyze refund impact and net vs gross revenue by region.',
};

const TABS: Array<{ id: WorkbenchTab; label: string }> = [
  { id: 'task', label: 'Task & Verification' },
  { id: 'handoffs', label: 'Signed handoffs' },
  { id: 'directory', label: 'Agent directory' },
];

export function WorkflowPanel({
  editableQuantity,
  selectedGoal,
  goalText,
  onGoalDraftChange,
  inclusionRules,
  ledgerPreview,
  activeRun,
  agents,
  inspectedAgentId,
  busy,
  onInspectAgent,
  onSaveAndRun,
}: WorkflowPanelProps) {
  const [activeTab, setActiveTab] = useState<WorkbenchTab>('task');
  const [qtyInput, setQtyInput] = useState(String(editableQuantity));
  const [goalChoice, setGoalChoice] = useState<GoalSelectionMode>(selectedGoal);
  const [questionText, setQuestionText] = useState(goalText);
  const [qtyError, setQtyError] = useState<string | null>(null);
  const tabRefs = useRef<Map<WorkbenchTab, HTMLButtonElement>>(new Map());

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
      setQtyError(
        `Enter a whole number between ${POLICY.MIN_EDITABLE_QUANTITY} and ${POLICY.MAX_EDITABLE_QUANTITY}.`
      );
      return null;
    }
    const n = Number(trimmed);
    if (n < POLICY.MIN_EDITABLE_QUANTITY || n > POLICY.MAX_EDITABLE_QUANTITY) {
      setQtyError(
        `Quantity must be between ${POLICY.MIN_EDITABLE_QUANTITY} and ${POLICY.MAX_EDITABLE_QUANTITY}.`
      );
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

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TABS.length - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      const target = TABS[nextIdx]!;
      setActiveTab(target.id);
      tabRefs.current.get(target.id)?.focus();
    }
  };

  const rowsToShow = activeRun?.inputLedger ?? ledgerPreview;
  const handoffCount = activeRun?.handoffs.length ?? 0;

  return (
    <section className="panel" aria-labelledby="workbench-heading">
      <div className="panel-head" style={{ marginBlockEnd: '10px' }}>
        <div className="panel-title-wrap">
          <Database size={16} aria-hidden="true" />
          <h2 id="workbench-heading">Operational Workbench</h2>
        </div>
        <span className="subtle-text">Synthetic sandbox · No external uploads</span>
      </div>

      {/* Single-row accessible tablist */}
      <div className="workbench-tabs" role="tablist" aria-label="Workspace detail views">
        {TABS.map((tab, idx) => {
          const selected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                if (el) tabRefs.current.set(tab.id, el);
                else tabRefs.current.delete(tab.id);
              }}
              id={`tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`tabpanel-${tab.id}`}
              tabIndex={selected ? 0 : -1}
              className="tab-btn"
              onClick={() => setActiveTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
            >
              {tab.id === 'task' && <FileCheck2 size={14} aria-hidden="true" />}
              {tab.id === 'handoffs' && <Fingerprint size={14} aria-hidden="true" />}
              {tab.id === 'directory' && <Users size={14} aria-hidden="true" />}
              <span>{tab.label}</span>
              {tab.id === 'handoffs' && <span className="tab-count">{handoffCount}</span>}
              {tab.id === 'directory' && <span className="tab-count">{agents.length}</span>}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Task input, Verification Report & Discovery */}
      <div
        id="tabpanel-task"
        role="tabpanel"
        aria-labelledby="tab-task"
        hidden={activeTab !== 'task'}
      >
        <form className="controls-form" onSubmit={handleSubmit} aria-label="Synthetic task parameters">
          <div className="form-field">
            <label htmlFor="ord-101-qty">Editable ORD-101 quantity</label>
            <span id="ord-101-qty-hint" className="field-hint">
              $15.00/unit · Try 4 to flip top region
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
                ? 'Steward interprets the question below into a validated plan'
                : 'Explicit dropdown selection overrides free-text wording'}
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
              <option value="regional_net_revenue">
                Explicit: Net revenue by region &amp; top region
              </option>
              <option value="refund_impact_by_region">
                Explicit: Refund impact &amp; net vs gross by region
              </option>
            </select>
          </div>

          <div className="form-field form-field-wide">
            <label htmlFor="goal-question">Short synthetic question</label>
            <span id="goal-question-hint" className="field-hint">
              Editing switches plan mode to Steward interpretation (no personal data)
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
            <span className="subtle-text">
              Includes 4 valid rows, 1 duplicate row &amp; 1 invalid row
            </span>
            <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
              <Play size={13} aria-hidden="true" />
              <span>Apply &amp; run verified report</span>
            </button>
          </div>
        </form>

        {/* Collapsed-by-default synthetic ledger & inclusion rules */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginBlockEnd: '14px' }}>
          <details className="disclosure">
            <summary>Synthetic sales ledger ({rowsToShow.length} rows — click to inspect)</summary>
            <div className="disclosure-body">
              <div
                className="table-wrapper"
                tabIndex={0}
                role="region"
                aria-labelledby="ledger-table-caption"
              >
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
                          className={
                            isExcludedPreview
                              ? 'row-excluded'
                              : row.editable
                                ? 'row-highlight'
                                : undefined
                          }
                        >
                          <td className="mono">#{row.rowIndex}</td>
                          <th scope="row" className="mono">
                            {row.orderId}
                          </th>
                          <td>{row.region}</td>
                          <td className="mono">{row.quantity}</td>
                          <td className="mono">{formatCents(row.unitPriceCents)}</td>
                          <td className="mono">{formatCents(row.refundCents)}</td>
                          <td>{row.note ?? (isExcludedPreview ? 'Excluded' : 'Included')}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </details>

          <details className="disclosure">
            <summary>Published ledger inclusion rules ({inclusionRules.length})</summary>
            <div className="disclosure-body">
              <ol style={{ margin: 0, paddingInlineStart: '18px' }}>
                {inclusionRules.map((rule) => (
                  <li key={rule}>{rule}</li>
                ))}
              </ol>
            </div>
          </details>
        </div>

        {/* Steward Planning Summary */}
        {activeRun?.plan && (
          <div className="metric-box" style={{ marginBlockEnd: '14px' }} data-testid="steward-plan-summary">
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
                marginBlockEnd: '6px',
              }}
            >
              <h3>Steward planning decision</h3>
              <StatusBadge
                tone={activeRun.plan.mode === 'llm' ? 'verified' : 'neutral'}
                label={`${activeRun.plan.mode === 'llm' ? 'Live AI planning' : 'Deterministic mode'} · ${activeRun.plan.provider}`}
              />
            </div>
            <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '3px' }}>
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
              <div className="subtle-text">{activeRun.plan.providerNote}</div>
              {!activeRun.plan.supported && activeRun.plan.unsupportedReason && (
                <div className="field-error" style={{ marginBlockStart: '4px' }}>
                  {activeRun.plan.unsupportedReason}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Published Verified Sales Report */}
        {activeRun?.finalReport && (
          <div style={{ marginBlockEnd: '14px' }} data-testid="verified-report-section">
            <div className="panel-head" style={{ marginBlockEnd: '10px' }}>
              <h3>Published verified sales report</h3>
              <StatusBadge tone="verified" label="SQL Audit Passed" icon="verified" />
            </div>

            <div className="outcome-split-grid" style={{ marginBlockStart: 0 }}>
              <div className="metric-box tone-verified">
                <div className="metric-box-label">Net revenue</div>
                <div className="metric-box-value major" data-testid="verified-net-revenue">
                  {formatCents(activeRun.finalReport.netRevenueCents)}
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-box-label">Top region</div>
                <div className="metric-box-value major" data-testid="verified-top-region">
                  {activeRun.finalReport.topRegion}
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-box-label">Gross / Refunds</div>
                <div className="metric-box-value">
                  {formatCents(activeRun.finalReport.grossRevenueCents)} /{' '}
                  {formatCents(activeRun.finalReport.totalRefundsCents)}
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-box-label">Rows valid / excluded</div>
                <div className="metric-box-value">
                  {activeRun.finalReport.validRowCount} / {activeRun.finalReport.excludedRowCount}
                </div>
              </div>
            </div>

            <div className="metric-box" style={{ marginBlockEnd: '10px' }} data-testid="verified-financial-summary">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBlockEnd: '4px' }}>
                <StatusBadge
                  tone="verified"
                  label="Verified · deterministic from SQL numbers"
                  icon="check"
                />
              </div>
              <p style={{ margin: 0, fontSize: '13.5px', color: 'var(--text-primary)' }}>
                {activeRun.finalReport.narrative}
              </p>

              {activeRun.finalReport.aiCommentary &&
                activeRun.finalReport.aiCommentaryMode === 'llm_qualitative' && (
                  <div
                    style={{
                      marginBlockStart: '8px',
                      paddingBlockStart: '8px',
                      borderTop: '1px solid var(--border-subtle)',
                    }}
                    data-testid="optional-ai-commentary"
                  >
                    <div className="subtle-text" style={{ fontWeight: 600 }}>
                      Optional AI commentary (unverified qualitative note ·{' '}
                      {activeRun.finalReport.aiCommentaryProvider ?? 'LLM'})
                    </div>
                    <p style={{ margin: '3px 0 0', fontSize: '13px', color: 'var(--text-secondary)' }}>
                      {activeRun.finalReport.aiCommentary}
                    </p>
                  </div>
                )}

              {activeRun.finalReport.aiCommentaryMode === 'rejected_fallback' &&
                activeRun.finalReport.aiCommentaryNote && (
                  <p className="subtle-text" style={{ margin: '6px 0 0' }}>
                    {activeRun.finalReport.aiCommentaryNote}
                  </p>
                )}
            </div>

            <div
              className="table-wrapper"
              tabIndex={0}
              role="region"
              aria-labelledby="region-breakdown-caption"
            >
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
                      <td className="mono">{reg.orderCount}</td>
                      <td className="mono">{formatCents(reg.grossCents)}</td>
                      <td className="mono">{formatCents(reg.refundCents)}</td>
                      <td className="mono">
                        <strong style={{ color: 'var(--text-primary)' }}>
                          {formatCents(reg.netCents)}
                        </strong>
                      </td>
                      <td className="mono">{reg.refundRatePct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Dynamic partner discovery ("Why selected?") */}
        {activeRun && activeRun.discoveries.length > 0 && (
          <div>
            <h3 style={{ marginBlockEnd: '8px' }}>Dynamic partner discovery</h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {activeRun.discoveries.map((disc, idx) => (
                <details key={`${disc.stage}-${idx}`} className="disclosure">
                  <summary>
                    Why selected? · {disc.stage} →{' '}
                    {disc.selectedHandle ?? 'No eligible candidate'}
                  </summary>
                  <div className="disclosure-body">
                    <p style={{ margin: '0 0 4px' }}>
                      <strong>Decision:</strong> {disc.reason}
                    </p>
                    <p className="subtle-text" style={{ margin: '0 0 8px' }}>
                      <strong>Formula:</strong> <span className="mono">{disc.formula}</span>
                    </p>
                    <div
                      className="table-wrapper"
                      tabIndex={0}
                      role="region"
                      aria-label={`Discovery rankings for ${disc.stage}`}
                    >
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
                              <td className="mono">
                                {cand.rankPosition ? `#${cand.rankPosition}` : '—'}
                              </td>
                              <th scope="row">
                                {cand.displayName}{' '}
                                <span className="subtle-text mono">({cand.handle})</span>
                              </th>
                              <td className="mono">
                                {cand.reputation} / {cand.completedJobs}
                              </td>
                              <td className="mono">{cand.rankScore ?? '—'}</td>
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
      </div>

      {/* TAB 2: Signed Ed25519 Handoffs */}
      <div
        id="tabpanel-handoffs"
        role="tabpanel"
        aria-labelledby="tab-handoffs"
        hidden={activeTab !== 'handoffs'}
      >
        {!activeRun || activeRun.handoffs.length === 0 ? (
          <p className="subtle-text" style={{ margin: 0 }}>
            No signed handoffs recorded in the active run yet. Click <strong>Run verified report</strong> or an attack simulation above to observe Ed25519 handoff verification.
          </p>
        ) : (
          <ol className="handoff-list" data-testid="handoffs-list">
            {activeRun.handoffs.map((h) => (
              <li
                key={h.id}
                className={`handoff-row${h.verified ? '' : ' is-rejected'}`}
              >
                <div className="handoff-head">
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    {h.verified ? (
                      <ShieldCheck size={14} aria-hidden="true" style={{ color: 'var(--verified)' }} />
                    ) : (
                      <ShieldX size={14} aria-hidden="true" style={{ color: 'var(--danger)' }} />
                    )}
                    <strong style={{ color: 'var(--text-primary)' }}>{h.stage}</strong>
                    <span className="mono" style={{ color: 'var(--text-secondary)' }}>
                      {h.claimedSenderHandle} → {h.recipientHandle}
                    </span>
                    <span className="badge badge-neutral mono">{h.action}</span>
                  </div>
                  <StatusBadge
                    tone={h.verified ? 'verified' : 'danger'}
                    label={h.verified ? 'Verified' : 'Rejected'}
                  />
                </div>
                <div style={{ fontSize: '12.5px', color: 'var(--text-secondary)', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                  <div>
                    <strong>Input:</strong> {h.inputSummary} · <strong>Output:</strong> {h.outputSummary}
                  </div>
                  <div>
                    <strong>Verifier:</strong> {h.verifierReason}
                  </div>
                  <div className="subtle-text mono">
                    SHA-256: {h.artifactDigest.slice(0, 16)}… · Nonce: {h.nonce.slice(0, 12)}… ·{' '}
                    {new Date(h.timestampIso).toLocaleTimeString([], { hour12: false })}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* TAB 3: Full Agent Directory */}
      <div
        id="tabpanel-directory"
        role="tabpanel"
        aria-labelledby="tab-directory"
        hidden={activeTab !== 'directory'}
      >
        <AgentRoster
          agents={agents}
          inspectedAgentId={inspectedAgentId}
          onInspectAgent={onInspectAgent}
        />
      </div>
    </section>
  );
}
