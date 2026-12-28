import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CircleStop, Clock, Play, RotateCcw } from 'lucide-react';
import type {
  EvidenceEvent,
  GoalSelectionMode,
  ScenarioType,
  WorkspaceState,
} from '../shared/types.js';
import {
  fetchWorkspace,
  resetMySandbox,
  startScenario,
  stepRunCheckpoint,
  stopActiveRun,
  toggleFreezeAgent,
} from './api.js';
import { ActionBar } from './components/ActionBar.js';
import { AgentInspector } from './components/AgentInspector.js';
import { EvidenceTimeline } from './components/EvidenceTimeline.js';
import { NetworkTopology } from './components/NetworkTopology.js';
import { NextHireReplayPanel } from './components/NextHireReplay.js';
import { ResultCard } from './components/ResultCard.js';
import { RunOutcomeStrip } from './components/RunOutcomeStrip.js';
import { ToastRegion, type ToastMessage } from './components/ToastRegion.js';
import { WorkflowPanel } from './components/WorkflowPanel.js';
import { WorkspaceSkeleton } from './components/WorkspaceSkeleton.js';
import { presentActiveRun } from './lib/scenarioPresentation.js';

function TrustMeshMark() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      style={{ flexShrink: 0 }}
    >
      <rect width="32" height="32" rx="7" fill="#151518" stroke="rgba(255,255,255,0.16)" />
      <path d="M9 11L16 16L23 11M16 16V23" stroke="#A1A1AA" strokeWidth="1.75" strokeLinecap="round" />
      <circle cx="9" cy="11" r="2.75" fill="#FAFAFA" />
      <circle cx="23" cy="11" r="2.75" fill="#FAFAFA" />
      <circle cx="16" cy="23" r="2.75" fill="#FAFAFA" />
      <circle cx="16" cy="16" r="3" fill="#34D399" />
    </svg>
  );
}

export function App() {
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');
  const [stepMode, setStepMode] = useState(false);
  const [highlightedEventId, setHighlightedEventId] = useState<number | null>(null);
  const [streamStatus, setStreamStatus] = useState<'connected' | 'reconnecting' | 'error'>('reconnecting');
  const [streamError, setStreamError] = useState<string | null>(null);
  const [draftGoal, setDraftGoal] = useState<GoalSelectionMode>('auto');
  const [draftGoalText, setDraftGoalText] = useState<string>(
    'Compute net revenue by region and identify the top region.'
  );

  // Mission Control UI state (purely presentational)
  const [inspectedAgentId, setInspectedAgentId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const lastEventIdRef = useRef(0);
  const initializedDraftRef = useRef(false);
  const inspectorTriggerRef = useRef<HTMLButtonElement | null>(null);

  const pushToast = useCallback((tone: ToastMessage['tone'], text: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setToasts([{ id, tone, text }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshWorkspace = useCallback(async (syncDraft = false) => {
    const state = await fetchWorkspace();
    lastEventIdRef.current = state.lastEventId;
    setWorkspace(state);
    if (syncDraft || !initializedDraftRef.current) {
      initializedDraftRef.current = true;
      setDraftGoal(state.selectedGoal);
      setDraftGoalText(state.goalText);
    }
    return state;
  }, []);

  const loadInitialWorkspace = useCallback(() => {
    setLoading(true);
    setErrorBanner(null);
    return refreshWorkspace()
      .catch((err) => {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to load TrustMesh workspace.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [refreshWorkspace]);

  // Initial workspace load (opens directly into a populated sandbox)
  useEffect(() => {
    let active = true;
    refreshWorkspace()
      .catch((err) => {
        if (active) {
          setErrorBanner(err instanceof Error ? err.message : 'Failed to load TrustMesh workspace.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshWorkspace]);

  // Live SSE event stream with ordered cursor deduplication and automatic reconnect
  useEffect(() => {
    if (!workspace?.sandboxId) return;

    const url = `/api/events/stream?afterId=${lastEventIdRef.current}`;
    const es = new EventSource(url);

    es.onopen = () => {
      setStreamStatus('connected');
      setStreamError(null);
    };

    es.onmessage = (msg) => {
      try {
        const ev = JSON.parse(msg.data) as EvidenceEvent;
        if (ev.id <= lastEventIdRef.current) return;
        lastEventIdRef.current = ev.id;

        setWorkspace((prev) => {
          if (!prev) return prev;
          if (prev.events.some((existing) => existing.id === ev.id)) return prev;
          return {
            ...prev,
            events: [...prev.events, ev].slice(-250),
            lastEventId: ev.id,
          };
        });

        // Refresh full structured state on terminal / checkpoint transitions
        if (
          ev.eventType === 'run_completed' ||
          ev.eventType === 'run_stopped' ||
          ev.eventType === 'checkpoint_paused' ||
          ev.eventType === 'agent_frozen' ||
          ev.eventType === 'agent_unfrozen'
        ) {
          void refreshWorkspace().catch(() => undefined);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    es.onerror = () => {
      setStreamStatus('reconnecting');
      setStreamError('Live event stream disconnected; attempting to reconnect...');
    };

    return () => {
      es.close();
    };
  }, [workspace?.sandboxId, refreshWorkspace]);

  const activeRun = workspace?.activeRun ?? null;
  const isRunActive = activeRun?.status === 'running' || activeRun?.status === 'paused';
  const isPaused = activeRun?.status === 'paused';

  const inspectedAgent = useMemo(
    () => workspace?.agents.find((a) => a.id === inspectedAgentId) ?? null,
    [workspace?.agents, inspectedAgentId]
  );

  const agentCounts = useMemo(() => {
    const list = workspace?.agents ?? [];
    const core = list.filter((a) => !a.isAttacker).length;
    const attackers = list.filter((a) => a.isAttacker).length;
    const frozen = list.filter((a) => a.isFrozen).length;
    return { core, attackers, frozen };
  }, [workspace?.agents]);

  const handleInspectAgent = useCallback(
    (agentId: string, triggerEl: HTMLButtonElement | null) => {
      setInspectedAgentId((cur) => {
        if (cur === agentId) return null;
        inspectorTriggerRef.current = triggerEl;
        return agentId;
      });
    },
    []
  );

  const handleCloseInspector = useCallback(() => {
    setInspectedAgentId(null);
    inspectorTriggerRef.current?.focus();
  }, []);

  const handleRunScenario = async (
    scenarioType: ScenarioType,
    overrides?: { editableQuantity?: number; selectedGoal?: GoalSelectionMode; goalText?: string }
  ) => {
    setBusyAction(scenarioType);
    setErrorBanner(null);
    setHighlightedEventId(null);
    try {
      const res = await startScenario({
        scenarioType,
        stepMode,
        quantityOverride: overrides?.editableQuantity,
        selectedGoal: overrides?.selectedGoal ?? (scenarioType === 'verified_report' ? draftGoal : undefined),
        goalText: overrides?.goalText ?? (scenarioType === 'verified_report' ? draftGoalText : undefined),
      });
      lastEventIdRef.current = res.workspace.lastEventId;
      setWorkspace(res.workspace);
      setDraftGoal(res.workspace.selectedGoal);
      setDraftGoalText(res.workspace.goalText);
      const outcome = res.workspace.activeRun?.status ?? 'running';
      const msg = `Server confirmed scenario "${scenarioType}": status is ${outcome}.`;
      setStatusMessage(msg);
      const verdict = presentActiveRun(res.workspace.activeRun, res.workspace.events);
      if (outcome !== 'running') {
        pushToast(verdict.toastTone, verdict.toastText);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to start scenario.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleContinueStep = async () => {
    if (!activeRun || activeRun.status !== 'paused') return;
    setBusyAction('step');
    setErrorBanner(null);
    try {
      const res = await stepRunCheckpoint(activeRun.id);
      lastEventIdRef.current = res.workspace.lastEventId;
      setWorkspace(res.workspace);
      setStatusMessage('Server confirmed checkpoint step resumed.');
      pushToast('neutral', 'Checkpoint resumed.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not resume step.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStopRun = async () => {
    if (!isRunActive) return;
    setBusyAction('stop');
    setErrorBanner(null);
    try {
      const res = await stopActiveRun(activeRun?.id);
      lastEventIdRef.current = res.workspace.lastEventId;
      setWorkspace(res.workspace);
      setStatusMessage(
        res.stopped ? 'Server confirmed run stopped and work tokens invalidated.' : 'No active run was running.'
      );
      if (res.stopped) {
        pushToast('danger', 'Run stopped & active work tokens invalidated.');
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to stop run.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleFreeze = async (agentId: string, frozen: boolean) => {
    setBusyAction(`freeze-${agentId}`);
    setErrorBanner(null);
    try {
      const res = await toggleFreezeAgent(agentId, frozen);
      lastEventIdRef.current = res.workspace.lastEventId;
      setWorkspace(res.workspace);
      const msg = `Server confirmed ${res.handle} is now ${res.isFrozen ? 'frozen' : 'unfrozen'}.`;
      setStatusMessage(msg);
      pushToast(res.isFrozen ? 'danger' : 'verified', `${res.handle} ${res.isFrozen ? 'frozen' : 'unfrozen'}.`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to update freeze state.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResetSandbox = async () => {
    setBusyAction('reset');
    setErrorBanner(null);
    setHighlightedEventId(null);
    setInspectedAgentId(null);
    try {
      const state = await resetMySandbox();
      lastEventIdRef.current = state.lastEventId;
      setWorkspace(state);
      setDraftGoal(state.selectedGoal);
      setDraftGoalText(state.goalText);
      setStatusMessage('Server confirmed your isolated sandbox has been reset.');
      pushToast('neutral', 'Isolated sandbox reset.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to reset sandbox.');
    } finally {
      setBusyAction(null);
    }
  };

  if (loading && !workspace) {
    return <WorkspaceSkeleton error={errorBanner} onRetry={() => void loadInitialWorkspace()} />;
  }

  return (
    <>
      <a href="#main-workspace" className="skip-link">
        Skip to workspace
      </a>

      {/* A. Global Header (~52px) */}
      <header className="global-header">
        <div className="global-header-inner">
          <div className="header-brand">
            <TrustMeshMark />
            <span className="brand-wordmark">TrustMesh</span>
            <span className="header-slash" aria-hidden="true">/</span>
            <span className="header-context">Network</span>
          </div>

          {workspace && (
            <div className="header-status-group">
              <span className="stream-indicator" title="Server-Sent Events live stream">
                <span
                  className={`status-dot ${
                    streamStatus === 'connected'
                      ? 'dot-verified'
                      : streamStatus === 'reconnecting'
                        ? 'dot-warning'
                        : 'dot-danger'
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {streamStatus === 'connected'
                    ? 'Connected'
                    : streamStatus === 'reconnecting'
                      ? 'Reconnecting'
                      : 'Offline'}
                </span>
              </span>

              <details className="mode-disclosure">
                <summary>
                  <span>{workspace.llmAvailable ? 'Live AI' : 'Deterministic'}</span>
                </summary>
                <div className="mode-popover">
                  <div style={{ fontWeight: 600, color: 'var(--text-primary)', marginBlockEnd: '4px' }}>
                    Planner Execution Mode
                  </div>
                  <div>{workspace.llmModeLabel}</div>
                </div>
              </details>

              <span className="sandbox-chip" title={`Isolated sandbox ID: ${workspace.sandboxId}`}>
                {workspace.sandboxId.slice(0, 8)}
              </span>

              <button
                type="button"
                className="btn btn-xs btn-ghost"
                disabled={busyAction !== null}
                onClick={() => void handleResetSandbox()}
              >
                <RotateCcw size={12} aria-hidden="true" />
                <span>Reset my sandbox</span>
              </button>
            </div>
          )}
        </div>
      </header>

      {/* B. Workspace Title (~58px) */}
      <div className="workspace-title-bar">
        <div className="title-stack">
          <span className="eyebrow-label">Agent Network</span>
          <h1>Can three agents produce a report you can trust?</h1>
        </div>

        {workspace && (
          <div className="workspace-meta-pills" aria-label="Network summary">
            <span className="meta-stat">
              <strong className="mono">{agentCounts.core}</strong> core agents
            </span>
            <span className="meta-stat">
              <strong className="mono">{agentCounts.attackers}</strong> sandbox attackers
            </span>
            {agentCounts.frozen > 0 && (
              <span className="meta-stat" style={{ borderColor: 'var(--danger-border)', color: 'var(--danger)' }}>
                <strong className="mono">{agentCounts.frozen}</strong> frozen
              </span>
            )}
          </div>
        )}
      </div>

      {/* C. Sticky Mission Control Action Bar */}
      <ActionBar
        busyAction={busyAction}
        isRunActive={isRunActive}
        stepMode={stepMode}
        onToggleStepMode={setStepMode}
        onRunScenario={(scenarioType) => void handleRunScenario(scenarioType)}
        onStopRun={() => void handleStopRun()}
      />

      <div aria-live="polite" className="visually-hidden">
        {statusMessage}
      </div>

      {/* D. Main Two-Column Mission Control Workspace */}
      <main id="main-workspace" className="mission-grid" tabIndex={-1}>
        <div className="mission-main">
          {errorBanner && (
            <div className="banner-error" role="alert">
              <span>{errorBanner}</span>
            </div>
          )}

          {isPaused && activeRun && (
            <div className="banner-checkpoint" role="status" data-testid="checkpoint-banner">
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <Clock size={15} aria-hidden="true" />
                <span>
                  <strong>Paused at checkpoint:</strong>{' '}
                  <span className="mono">{activeRun.pausedAtStage}</span> — test{' '}
                  <strong>Stop run</strong> or <strong>Freeze</strong>, or continue.
                </span>
              </div>
              <div style={{ display: 'inline-flex', gap: '8px' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => void handleContinueStep()}
                >
                  <Play size={13} aria-hidden="true" />
                  <span>Continue next step</span>
                </button>
                <button
                  type="button"
                  className="btn btn-danger-outline btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => void handleStopRun()}
                >
                  <CircleStop size={13} aria-hidden="true" />
                  <span>Stop run</span>
                </button>
              </div>
            </div>
          )}

          {activeRun && workspace && (
            <RunOutcomeStrip
              run={activeRun}
              events={workspace.events}
              onViewEvidence={(eventId) => {
                if (eventId !== null) {
                  setHighlightedEventId(eventId);
                } else {
                  document
                    .getElementById('result-card-section')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                }
              }}
            />
          )}

          {workspace && (
            <NetworkTopology
              agents={workspace.agents}
              activeRun={activeRun}
              events={workspace.events}
              inspectedAgentId={inspectedAgentId}
              busyAction={busyAction}
              onInspectAgent={handleInspectAgent}
              onToggleFreeze={(agentId, frozen) => void handleToggleFreeze(agentId, frozen)}
            />
          )}

          {activeRun?.resultCard && (
            <ResultCard
              card={activeRun.resultCard}
              activeRun={activeRun}
              events={workspace?.events}
              busy={busyAction !== null}
              onJumpToEvent={(id) => setHighlightedEventId(id)}
              onRunAgain={() => void handleRunScenario(activeRun.scenarioType)}
              onResetSandbox={() => void handleResetSandbox()}
            />
          )}

          {activeRun?.replay && <NextHireReplayPanel replay={activeRun.replay} />}

          {workspace && (
            <WorkflowPanel
              editableQuantity={workspace.editableQuantity}
              selectedGoal={draftGoal}
              goalText={draftGoalText}
              onGoalDraftChange={(nextGoal, nextText) => {
                setDraftGoal(nextGoal);
                setDraftGoalText(nextText);
              }}
              inclusionRules={workspace.inclusionRules}
              ledgerPreview={workspace.ledgerPreview}
              activeRun={activeRun}
              agents={workspace.agents}
              inspectedAgentId={inspectedAgentId}
              busy={busyAction !== null}
              onInspectAgent={handleInspectAgent}
              onSaveAndRun={(params) => void handleRunScenario('verified_report', params)}
            />
          )}
        </div>

        {/* Right Rail: Contextual Inspector + Live Audit Feed */}
        <div className="mission-rail">
          {inspectedAgent && (
            <AgentInspector agent={inspectedAgent} onClose={handleCloseInspector} />
          )}

          {workspace && (
            <EvidenceTimeline
              events={workspace.events}
              agents={workspace.agents}
              highlightedEventId={highlightedEventId}
              streamStatus={streamStatus}
              streamError={streamError}
            />
          )}
        </div>
      </main>

      <ToastRegion toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
