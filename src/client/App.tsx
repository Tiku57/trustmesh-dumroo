import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { ResultCard } from './components/ResultCard.js';
import { NextHireReplayPanel } from './components/NextHireReplay.js';
import { AgentRoster } from './components/AgentRoster.js';
import { WorkflowPanel } from './components/WorkflowPanel.js';
import { EvidenceTimeline } from './components/EvidenceTimeline.js';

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

  const lastEventIdRef = useRef(0);
  const initializedDraftRef = useRef(false);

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
      setStatusMessage(`Server confirmed scenario "${scenarioType}": status is ${outcome}.`);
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
      setStatusMessage(
        `Server confirmed ${res.handle} is now ${res.isFrozen ? 'frozen' : 'unfrozen'}.`
      );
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
    try {
      const state = await resetMySandbox();
      lastEventIdRef.current = state.lastEventId;
      setWorkspace(state);
      setDraftGoal(state.selectedGoal);
      setDraftGoalText(state.goalText);
      setStatusMessage('Server confirmed your isolated sandbox has been reset.');
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to reset sandbox.');
    } finally {
      setBusyAction(null);
    }
  };

  if (loading && !workspace) {
    return (
      <main className="workspace-shell">
        <div className="panel">
          <h1>Can three agents produce a report you can trust?</h1>
          <p>Provisioning your isolated TrustMesh sandbox...</p>
        </div>
      </main>
    );
  }

  return (
    <>
      <a href="#main-workspace" className="skip-link">
        Skip to workspace
      </a>

      <header className="app-header">
        <div className="header-inner">
          <div className="header-top">
            <div className="brand-row">
              <span className="brand-tag">TrustMesh</span>
              <h1>Can three agents produce a report you can trust?</h1>
            </div>
            {workspace && (
              <div className="meta-strip">
                <span>Isolated sandbox: <strong className="mono">{workspace.sandboxId.slice(0, 8)}</strong></span>
                <span>{workspace.llmModeLabel}</span>
              </div>
            )}
          </div>

          <div className="action-toolbar" role="toolbar" aria-label="Scenario and control actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={busyAction !== null}
              onClick={() => void handleRunScenario('verified_report')}
            >
              Run verified report
            </button>

            <span className="toolbar-divider" aria-hidden="true" />

            <button
              type="button"
              className="btn"
              disabled={busyAction !== null}
              onClick={() => void handleRunScenario('impersonation')}
            >
              Impersonation
            </button>

            <button
              type="button"
              className="btn"
              disabled={busyAction !== null}
              onClick={() => void handleRunScenario('fake_reviews')}
            >
              Fake reviews
            </button>

            <button
              type="button"
              className="btn"
              disabled={busyAction !== null}
              onClick={() => void handleRunScenario('bad_work')}
            >
              Bad work
            </button>

            <span className="toolbar-divider" aria-hidden="true" />

            <button
              type="button"
              className="btn btn-stop"
              disabled={!isRunActive || busyAction === 'stop'}
              aria-describedby="stop-run-reason"
              onClick={() => void handleStopRun()}
            >
              Stop run
            </button>

            <label className="step-toggle" htmlFor="step-mode-checkbox">
              <input
                id="step-mode-checkbox"
                type="checkbox"
                checked={stepMode}
                onChange={(e) => setStepMode(e.target.checked)}
              />
              <span>Step through handoffs</span>
            </label>

            <button
              type="button"
              className="btn btn-subtle"
              disabled={busyAction !== null}
              onClick={() => void handleResetSandbox()}
            >
              Reset my sandbox
            </button>
          </div>

          <div className="meta-strip">
            <span id="stop-run-reason">
              {isRunActive
                ? 'Active run in progress — click Stop run to persist cancellation and invalidate active work tokens.'
                : 'Stop run is inactive because no run is currently active. Enable "Step through handoffs" to pause and test Stop run or Freeze.'}
            </span>
          </div>
        </div>
      </header>

      <div aria-live="polite" className="visually-hidden">
        {statusMessage}
      </div>

      <main id="main-workspace" className="workspace-shell" tabIndex={-1}>
        <div className="primary-column">
          {errorBanner && (
            <div className="banner-error" role="alert">
              {errorBanner}
            </div>
          )}

          {isPaused && activeRun && (
            <div className="banner-pause" role="status" data-testid="checkpoint-banner">
              <div>
                <strong>Paused at backend checkpoint:</strong>{' '}
                <span className="mono">{activeRun.pausedAtStage}</span>. Inspect the signed
                handoff below, test <strong>Stop run</strong> or <strong>Freeze</strong> an agent,
                or continue.
              </div>
              <div style={{ display: 'flex', gap: '0.5rem' }}>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => void handleContinueStep()}
                >
                  Continue next step
                </button>
                <button
                  type="button"
                  className="btn btn-stop btn-sm"
                  disabled={busyAction !== null}
                  onClick={() => void handleStopRun()}
                >
                  Stop run
                </button>
              </div>
            </div>
          )}

          {activeRun?.resultCard && (
            <ResultCard
              card={activeRun.resultCard}
              busy={busyAction !== null}
              onJumpToEvent={(id) => setHighlightedEventId(id)}
              onRunAgain={() => void handleRunScenario(activeRun.scenarioType)}
              onResetSandbox={() => void handleResetSandbox()}
            />
          )}

          {activeRun?.replay && <NextHireReplayPanel replay={activeRun.replay} />}

          {workspace && (
            <>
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
                busy={busyAction !== null}
                onSaveAndRun={(params) =>
                  void handleRunScenario('verified_report', params)
                }
              />

              <AgentRoster
                agents={workspace.agents}
                busy={busyAction !== null}
                onToggleFreeze={(agentId, frozen) => void handleToggleFreeze(agentId, frozen)}
              />
            </>
          )}
        </div>

        <div className="evidence-column">
          {workspace && (
            <EvidenceTimeline
              events={workspace.events}
              highlightedEventId={highlightedEventId}
              streamStatus={streamStatus}
              streamError={streamError}
            />
          )}
        </div>
      </main>
    </>
  );
}
