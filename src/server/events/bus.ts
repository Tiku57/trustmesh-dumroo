import type { PoolClient } from 'pg';
import type { EvidenceEvent } from '../../shared/types.js';
import { query } from '../db/pool.js';

type EventListener = (event: EvidenceEvent) => void;

const sandboxListeners = new Map<string, Set<EventListener>>();

export function subscribeToSandboxEvents(
  sandboxId: string,
  listener: EventListener
): () => void {
  let set = sandboxListeners.get(sandboxId);
  if (!set) {
    set = new Set();
    sandboxListeners.set(sandboxId, set);
  }
  set.add(listener);
  return () => {
    const current = sandboxListeners.get(sandboxId);
    if (!current) return;
    current.delete(listener);
    if (current.size === 0) {
      sandboxListeners.delete(sandboxId);
    }
  };
}

export function publishEventToSubscribers(sandboxId: string, event: EvidenceEvent): void {
  const listeners = sandboxListeners.get(sandboxId);
  if (!listeners) return;
  for (const listener of listeners) {
    try {
      listener(event);
    } catch {
      // Ignore individual closed SSE stream listener errors
    }
  }
}

export interface AppendEventInput {
  sandboxId: string;
  runId?: string | null;
  eventType: string;
  actorAgentId?: string | null;
  actorHandle?: string | null;
  summary: string;
  payload?: Record<string, unknown>;
}

export async function appendEvent(
  input: AppendEventInput,
  client?: PoolClient
): Promise<EvidenceEvent> {
  const sql = `
    INSERT INTO events (sandbox_id, run_id, event_type, actor_agent_id, summary, payload_json)
    VALUES ($1, $2, $3, $4, $5, $6::jsonb)
    RETURNING id, run_id, event_type, actor_agent_id, summary, payload_json, created_at
  `;
  const params = [
    input.sandboxId,
    input.runId ?? null,
    input.eventType,
    input.actorAgentId ?? null,
    input.summary,
    JSON.stringify(input.payload ?? {}),
  ];

  const res = client
    ? await client.query<{
        id: string;
        run_id: string | null;
        event_type: string;
        actor_agent_id: string | null;
        summary: string;
        payload_json: Record<string, unknown>;
        created_at: Date;
      }>(sql, params)
    : await query<{
        id: string;
        run_id: string | null;
        event_type: string;
        actor_agent_id: string | null;
        summary: string;
        payload_json: Record<string, unknown>;
        created_at: Date;
      }>(sql, params);

  const row = res.rows[0]!;
  const event: EvidenceEvent = {
    id: Number(row.id),
    runId: row.run_id,
    eventType: row.event_type,
    actorAgentId: row.actor_agent_id,
    actorHandle: input.actorHandle ?? null,
    summary: row.summary,
    payload: row.payload_json ?? {},
    createdAt: row.created_at.toISOString(),
  };

  // Emit immediately when not inside an uncommitted tx (or notify right after commit via helper)
  if (!client) {
    publishEventToSubscribers(input.sandboxId, event);
  }
  return event;
}

export async function listEventsAfter(
  sandboxId: string,
  afterId: number,
  limit = 200
): Promise<EvidenceEvent[]> {
  const res = await query<{
    id: string;
    run_id: string | null;
    event_type: string;
    actor_agent_id: string | null;
    actor_handle: string | null;
    summary: string;
    payload_json: Record<string, unknown>;
    created_at: Date;
  }>(
    `
    SELECT e.id, e.run_id, e.event_type, e.actor_agent_id, a.handle AS actor_handle,
           e.summary, e.payload_json, e.created_at
    FROM events e
    LEFT JOIN agents a ON a.id = e.actor_agent_id
    WHERE e.sandbox_id = $1 AND e.id > $2
    ORDER BY e.id ASC
    LIMIT $3
    `,
    [sandboxId, afterId, limit]
  );

  return res.rows.map((row) => ({
    id: Number(row.id),
    runId: row.run_id,
    eventType: row.event_type,
    actorAgentId: row.actor_agent_id,
    actorHandle: row.actor_handle,
    summary: row.summary,
    payload: row.payload_json ?? {},
    createdAt: row.created_at.toISOString(),
  }));
}
