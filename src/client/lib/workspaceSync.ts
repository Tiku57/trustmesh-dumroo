import type { EvidenceEvent, RunStatus, WorkspaceState } from '../../shared/types.js';

export const TERMINAL_RUN_STATUSES = new Set<RunStatus>([
  'verified',
  'rejected',
  'stopped',
  'interrupted',
]);

export const SYNC_RETRY_DELAYS_MS = [1000, 2500] as const;

const WORKSPACE_REFRESH_EVENTS = new Set<string>([
  'run_completed',
  'run_stopped',
  'run_interrupted',
  'run_error',
  'checkpoint_paused',
  'agent_frozen',
  'agent_unfrozen',
]);

const TERMINAL_EVENTS = new Set<string>([
  'run_completed',
  'run_stopped',
  'run_interrupted',
  'run_error',
]);

/**
 * Pure monotonic state merger ensuring late or out-of-order HTTP responses
 * (such as an earlier POST /api/runs returning after a Stop or Freeze)
 * can NEVER overwrite a newer confirmed workspace or resurrect a stopped run.
 */
export function mergeWorkspaceSnapshot(
  current: WorkspaceState | null,
  incoming: WorkspaceState,
  options?: { allowReset?: boolean }
): WorkspaceState {
  if (options?.allowReset || !current || current.sandboxId !== incoming.sandboxId) {
    return incoming;
  }

  // Strictly stale snapshot for the same sandbox -> keep newer confirmed state
  if (incoming.lastEventId < current.lastEventId) {
    return current;
  }

  // Same cursor: never regress a confirmed terminal run back to running/paused
  if (
    incoming.lastEventId === current.lastEventId &&
    current.activeRun &&
    incoming.activeRun &&
    current.activeRun.id === incoming.activeRun.id &&
    TERMINAL_RUN_STATUSES.has(current.activeRun.status) &&
    !TERMINAL_RUN_STATUSES.has(incoming.activeRun.status)
  ) {
    return current;
  }

  // Merge any SSE events already buffered at higher IDs (defensive deduplication)
  const eventMap = new Map<number, EvidenceEvent>();
  for (const ev of incoming.events) {
    eventMap.set(ev.id, ev);
  }
  for (const ev of current.events) {
    if (!eventMap.has(ev.id)) {
      eventMap.set(ev.id, ev);
    }
  }
  const mergedEvents = [...eventMap.values()]
    .sort((a, b) => a.id - b.id)
    .slice(-250);
  const maxEventId = Math.max(
    incoming.lastEventId,
    current.lastEventId,
    mergedEvents.length > 0 ? mergedEvents[mergedEvents.length - 1]!.id : 0
  );

  return {
    ...incoming,
    events: mergedEvents,
    lastEventId: maxEventId,
  };
}

/**
 * Derives live active-run tracking and structured-refresh triggers from an incoming SSE event.
 * Keeps Stop run immediately actionable on `run_started` without waiting for POST /api/runs.
 */
export function processSseEventState(
  event: EvidenceEvent,
  currentLiveRunId: string | null
): {
  nextLiveRunId: string | null;
  needsWorkspaceRefresh: boolean;
} {
  let nextLiveRunId = currentLiveRunId;

  if (event.eventType === 'run_started' && event.runId) {
    nextLiveRunId = event.runId;
  } else if (event.eventType === 'checkpoint_paused' && event.runId) {
    nextLiveRunId = event.runId;
  } else if (TERMINAL_EVENTS.has(event.eventType)) {
    if (!event.runId || event.runId === currentLiveRunId) {
      nextLiveRunId = null;
    }
  } else if (event.eventType === 'agent_frozen') {
    const cancelledRunId =
      typeof event.payload?.cancelledRunId === 'string' ? event.payload.cancelledRunId : null;
    if (cancelledRunId && cancelledRunId === currentLiveRunId) {
      nextLiveRunId = null;
    }
  }

  return {
    nextLiveRunId,
    needsWorkspaceRefresh: WORKSPACE_REFRESH_EVENTS.has(event.eventType),
  };
}
