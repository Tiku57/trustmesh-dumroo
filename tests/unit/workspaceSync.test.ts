import { describe, expect, it } from 'vitest';
import type { EvidenceEvent, RunSummary, WorkspaceState } from '../../src/shared/types.js';
import {
  mergeWorkspaceSnapshot,
  processSseEventState,
} from '../../src/client/lib/workspaceSync.js';

function makeRun(partial: Partial<RunSummary>): RunSummary {
  return {
    id: 'run-1',
    scenarioType: 'verified_report',
    status: 'running',
    stepMode: false,
    pausedAtStage: null,
    goalText: 'Compute net revenue by region',
    plan: null,
    inputLedger: [],
    cleanedLedger: null,
    finalReport: null,
    auditorComparison: null,
    resultCard: null,
    replay: null,
    discoveries: [],
    handoffs: [],
    createdAt: '2026-12-28T04:00:00.000Z',
    updatedAt: '2026-12-28T04:00:00.000Z',
    completedAt: null,
    ...partial,
  };
}

function makeWorkspace(partial: Partial<WorkspaceState>): WorkspaceState {
  return {
    sandboxId: 'sb-1',
    editableQuantity: 2,
    selectedGoal: 'auto',
    goalText: 'Compute net revenue by region',
    llmAvailable: false,
    llmModeLabel: 'Deterministic',
    inclusionRules: [],
    ledgerPreview: [],
    agents: [],
    activeRun: null,
    recentRuns: [],
    events: [],
    lastEventId: 1,
    ...partial,
  };
}

function makeEvent(partial: Partial<EvidenceEvent>): EvidenceEvent {
  return {
    id: 1,
    runId: 'run-1',
    eventType: 'run_started',
    actorAgentId: null,
    actorHandle: null,
    summary: 'Started',
    payload: {},
    createdAt: '2026-12-28T04:00:00.000Z',
    ...partial,
  };
}

describe('workspaceSync monotonic merge & SSE live-run tracking', () => {
  it('ignores a stale workspace snapshot with lower lastEventId so late POST /api/runs cannot overwrite Stop or Freeze', () => {
    const confirmedStopped = makeWorkspace({
      lastEventId: 12,
      activeRun: makeRun({ id: 'run-1', status: 'stopped' }),
      events: [makeEvent({ id: 12, eventType: 'run_stopped' })],
    });
    const lateStaleRunning = makeWorkspace({
      lastEventId: 10,
      activeRun: makeRun({ id: 'run-1', status: 'running' }),
      events: [makeEvent({ id: 10, eventType: 'run_started' })],
    });

    const merged = mergeWorkspaceSnapshot(confirmedStopped, lateStaleRunning);
    expect(merged).toBe(confirmedStopped);
    expect(merged.activeRun?.status).toBe('stopped');
    expect(merged.lastEventId).toBe(12);
  });

  it('never regresses a terminal run status back to running/paused even at identical lastEventId', () => {
    const confirmedStopped = makeWorkspace({
      lastEventId: 12,
      activeRun: makeRun({ id: 'run-1', status: 'stopped' }),
    });
    const staleSameCursor = makeWorkspace({
      lastEventId: 12,
      activeRun: makeRun({ id: 'run-1', status: 'running' }),
    });

    const merged = mergeWorkspaceSnapshot(confirmedStopped, staleSameCursor);
    expect(merged.activeRun?.status).toBe('stopped');
  });

  it('merges newer snapshots and preserves any higher-ID SSE events already buffered', () => {
    const current = makeWorkspace({
      lastEventId: 10,
      events: [makeEvent({ id: 9 }), makeEvent({ id: 10 })],
    });
    const incoming = makeWorkspace({
      lastEventId: 11,
      activeRun: makeRun({ id: 'run-1', status: 'verified' }),
      events: [makeEvent({ id: 10 }), makeEvent({ id: 11, eventType: 'run_completed' })],
    });

    const merged = mergeWorkspaceSnapshot(current, incoming);
    expect(merged.lastEventId).toBe(11);
    expect(merged.activeRun?.status).toBe('verified');
    expect(merged.events.map((e) => e.id)).toEqual([9, 10, 11]);
  });

  it('accepts a fresh sandbox snapshot on sandbox reset or sandboxId rotation', () => {
    const oldSandbox = makeWorkspace({ sandboxId: 'sb-1', lastEventId: 50 });
    const resetSandbox = makeWorkspace({ sandboxId: 'sb-2', lastEventId: 1 });

    const merged = mergeWorkspaceSnapshot(oldSandbox, resetSandbox);
    expect(merged.sandboxId).toBe('sb-2');
    expect(merged.lastEventId).toBe(1);
  });

  it('enables liveRunId immediately on run_started and clears it on terminal or cancelling freeze events', () => {
    const started = processSseEventState(
      makeEvent({ id: 2, runId: 'run-live', eventType: 'run_started' }),
      null
    );
    expect(started.nextLiveRunId).toBe('run-live');
    expect(started.needsWorkspaceRefresh).toBe(false);

    const paused = processSseEventState(
      makeEvent({ id: 3, runId: 'run-live', eventType: 'checkpoint_paused' }),
      'run-live'
    );
    expect(paused.nextLiveRunId).toBe('run-live');
    expect(paused.needsWorkspaceRefresh).toBe(true);

    const stopped = processSseEventState(
      makeEvent({ id: 4, runId: 'run-live', eventType: 'run_stopped' }),
      'run-live'
    );
    expect(stopped.nextLiveRunId).toBeNull();
    expect(stopped.needsWorkspaceRefresh).toBe(true);

    const errEv = processSseEventState(
      makeEvent({ id: 5, runId: 'run-2', eventType: 'run_error' }),
      'run-2'
    );
    expect(errEv.nextLiveRunId).toBeNull();
    expect(errEv.needsWorkspaceRefresh).toBe(true);

    const interruptedEv = processSseEventState(
      makeEvent({ id: 6, runId: 'run-3', eventType: 'run_interrupted' }),
      'run-3'
    );
    expect(interruptedEv.nextLiveRunId).toBeNull();
    expect(interruptedEv.needsWorkspaceRefresh).toBe(true);

    const freezeCancelling = processSseEventState(
      makeEvent({
        id: 7,
        runId: 'run-4',
        eventType: 'agent_frozen',
        payload: { cancelledRunId: 'run-4' },
      }),
      'run-4'
    );
    expect(freezeCancelling.nextLiveRunId).toBeNull();
    expect(freezeCancelling.needsWorkspaceRefresh).toBe(true);
  });
});
