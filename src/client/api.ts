import type { GoalSelectionMode, ScenarioType, WorkspaceState } from '../shared/types.js';

async function apiRequest<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(data.error ?? `Request failed (${res.status})`);
  }
  return data as T;
}

export function fetchWorkspace(): Promise<WorkspaceState> {
  return apiRequest<WorkspaceState>('/api/workspace', { method: 'GET' });
}

export function updateSandboxSettings(payload: {
  editableQuantity?: number;
  selectedGoal?: GoalSelectionMode;
  goalText?: string;
}): Promise<WorkspaceState> {
  return apiRequest<WorkspaceState>('/api/sandbox/settings', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function resetMySandbox(): Promise<WorkspaceState> {
  return apiRequest<WorkspaceState>('/api/sandbox/reset', {
    method: 'POST',
    body: JSON.stringify({}),
  });
}

export function startScenario(payload: {
  scenarioType: ScenarioType;
  stepMode?: boolean;
  quantityOverride?: number;
  selectedGoal?: GoalSelectionMode;
  goalText?: string;
}): Promise<{ runId: string; workspace: WorkspaceState }> {
  return apiRequest<{ runId: string; workspace: WorkspaceState }>('/api/runs', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function stepRunCheckpoint(runId: string): Promise<{ resumed: boolean; workspace: WorkspaceState }> {
  return apiRequest<{ resumed: boolean; workspace: WorkspaceState }>(
    `/api/runs/${encodeURIComponent(runId)}/step`,
    {
      method: 'POST',
      body: JSON.stringify({}),
    }
  );
}

export function stopActiveRun(runId?: string): Promise<{ stopped: boolean; workspace: WorkspaceState }> {
  return apiRequest<{ stopped: boolean; workspace: WorkspaceState }>('/api/runs/stop', {
    method: 'POST',
    body: JSON.stringify(runId ? { runId } : {}),
  });
}

export function toggleFreezeAgent(
  agentId: string,
  frozen: boolean
): Promise<{ handle: string; isFrozen: boolean; workspace: WorkspaceState }> {
  return apiRequest<{ handle: string; isFrozen: boolean; workspace: WorkspaceState }>(
    `/api/agents/${encodeURIComponent(agentId)}/freeze`,
    {
      method: 'POST',
      body: JSON.stringify({ frozen }),
    }
  );
}
