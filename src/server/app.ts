import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import cookieParser from 'cookie-parser';
import { z } from 'zod';
import { getConfig } from './config.js';
import { checkDatabaseHealth, query } from './db/pool.js';
import {
  checkSandboxRateLimit,
  resetVisitorSandbox,
  resolveOrCreateSandbox,
} from './session/sandbox.js';
import { listAgentProfiles } from './registry/seed.js';
import {
  getRunSummary,
  resumeStepCheckpoint,
  setAgentFrozen,
  startScenarioRun,
  stopRun,
} from './runner/orchestrator.js';
import { listEventsAfter, subscribeToSandboxEvents } from './events/bus.js';
import {
  DEFAULT_SYNTHETIC_LEDGER,
  LEDGER_INCLUSION_RULES,
  buildLedgerWithQuantityOverride,
} from '../shared/ledgerFixture.js';
import { POLICY } from '../shared/policy.js';
import type {
  GoalSelectionMode,
  RunStatus,
  ScenarioType,
  WorkspaceState,
} from '../shared/types.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const updateSettingsSchema = z.object({
  editableQuantity: z
    .number()
    .int()
    .min(POLICY.MIN_EDITABLE_QUANTITY)
    .max(POLICY.MAX_EDITABLE_QUANTITY)
    .optional(),
  selectedGoal: z.enum(['auto', 'regional_net_revenue', 'refund_impact_by_region']).optional(),
  goalText: z.string().trim().min(3).max(POLICY.MAX_GOAL_LENGTH).optional(),
});

const startRunSchema = z.object({
  scenarioType: z.enum(['verified_report', 'impersonation', 'fake_reviews', 'bad_work']),
  stepMode: z.boolean().optional(),
  quantityOverride: z
    .number()
    .int()
    .min(POLICY.MIN_EDITABLE_QUANTITY)
    .max(POLICY.MAX_EDITABLE_QUANTITY)
    .optional(),
  selectedGoal: z.enum(['auto', 'regional_net_revenue', 'refund_impact_by_region']).optional(),
  goalText: z.string().trim().min(3).max(POLICY.MAX_GOAL_LENGTH).optional(),
});

const freezeSchema = z.object({
  frozen: z.boolean(),
});

const uuidSchema = z.string().uuid();

async function buildWorkspaceState(sandboxId: string): Promise<WorkspaceState> {
  const config = getConfig();
  const sbRes = await query<{
    editable_quantity: number;
    selected_goal: GoalSelectionMode;
    goal_text: string;
  }>(
    'SELECT editable_quantity, selected_goal, goal_text FROM sandboxes WHERE id = $1',
    [sandboxId]
  );
  const sb = sbRes.rows[0];
  if (!sb) throw new Error('Sandbox disappeared');

  const agents = await listAgentProfiles(sandboxId);

  const recentRunsRes = await query<{
    id: string;
    scenario_type: ScenarioType;
    status: RunStatus;
    created_at: Date;
    completed_at: Date | null;
    result_card_json: { headline?: string } | null;
  }>(
    `
    SELECT id, scenario_type, status, created_at, completed_at, result_card_json
    FROM runs
    WHERE sandbox_id = $1
    ORDER BY created_at DESC
    LIMIT 12
    `,
    [sandboxId]
  );

  const latestRunId = recentRunsRes.rows[0]?.id ?? null;
  const activeRun = latestRunId ? await getRunSummary(sandboxId, latestRunId) : null;
  const events = await listEventsAfter(sandboxId, 0, 200);
  const lastEventId = events.length > 0 ? events[events.length - 1]!.id : 0;

  return {
    sandboxId,
    editableQuantity: sb.editable_quantity,
    selectedGoal: sb.selected_goal,
    goalText: sb.goal_text,
    llmAvailable: config.llmAvailable,
    llmModeLabel: config.llmAvailable
      ? `Live AI planning enabled (${config.geminiApiKey ? `Gemini ${config.geminiModel}` : `OpenAI ${config.openaiModel}`}) with deterministic fallback`
      : 'Deterministic fallback mode (no server LLM API key configured)',
    inclusionRules: LEDGER_INCLUSION_RULES,
    ledgerPreview: buildLedgerWithQuantityOverride(DEFAULT_SYNTHETIC_LEDGER, sb.editable_quantity),
    agents,
    activeRun,
    recentRuns: recentRunsRes.rows.map((r) => ({
      id: r.id,
      scenarioType: r.scenario_type,
      status: r.status,
      createdAt: r.created_at.toISOString(),
      completedAt: r.completed_at ? r.completed_at.toISOString() : null,
      headline: r.result_card_json?.headline ?? `Scenario: ${r.scenario_type} (${r.status})`,
    })),
    events,
    lastEventId,
  };
}

export function createApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));
  app.use(cookieParser());

  // Security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // Bounded health endpoint (no sensitive values)
  app.get('/healthz', async (_req, res) => {
    const db = await checkDatabaseHealth(2500);
    if (!db.ok) {
      res.status(503).json({ ok: false, database: 'unavailable', latencyMs: db.latencyMs });
      return;
    }
    res.status(200).json({ ok: true, database: 'ready', latencyMs: db.latencyMs });
  });

  // Resolve or create isolated visitor workspace
  app.get('/api/workspace', async (req, res, next) => {
    try {
      const sandboxId = await resolveOrCreateSandbox(req, res);
      const state = await buildWorkspaceState(sandboxId);
      res.json(state);
    } catch (err) {
      next(err);
    }
  });

  // Update synthetic editable quantity or business goal for this visitor's sandbox
  app.patch('/api/sandbox/settings', async (req, res, next) => {
    try {
      const sandboxId = await resolveOrCreateSandbox(req, res);
      const parsed = updateSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid sandbox settings',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const updates: string[] = [];
      const values: unknown[] = [];
      let idx = 1;

      if (parsed.data.editableQuantity !== undefined) {
        updates.push(`editable_quantity = $${idx++}`);
        values.push(parsed.data.editableQuantity);
      }
      if (parsed.data.selectedGoal !== undefined) {
        updates.push(`selected_goal = $${idx++}`);
        values.push(parsed.data.selectedGoal);
      }
      if (parsed.data.goalText !== undefined) {
        updates.push(`goal_text = $${idx++}`);
        values.push(parsed.data.goalText);
      }

      if (updates.length > 0) {
        values.push(sandboxId);
        await query(
          `UPDATE sandboxes SET ${updates.join(', ')}, last_seen_at = NOW() WHERE id = $${idx}`,
          values
        );
      }

      const state = await buildWorkspaceState(sandboxId);
      res.json(state);
    } catch (err) {
      next(err);
    }
  });

  // Reset ONLY this visitor's sandbox
  app.post('/api/sandbox/reset', async (req, res, next) => {
    try {
      const currentSandboxId = await resolveOrCreateSandbox(req, res);
      await stopRun(currentSandboxId, undefined, 'Sandbox reset requested by visitor.');
      const newSandboxId = await resetVisitorSandbox(currentSandboxId, res);
      const state = await buildWorkspaceState(newSandboxId);
      res.json(state);
    } catch (err) {
      next(err);
    }
  });

  // Start any of the four scenarios
  app.post('/api/runs', async (req, res, next) => {
    try {
      const sandboxId = await resolveOrCreateSandbox(req, res);
      const rate = checkSandboxRateLimit(sandboxId);
      if (!rate.allowed) {
        res.status(429).json({
          error: `Rate limit exceeded. Try again in ${rate.retryAfterSeconds}s.`,
          retryAfterSeconds: rate.retryAfterSeconds,
        });
        return;
      }

      const parsed = startRunSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid run request',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      // Persist updated editableQuantity / goal if supplied directly in run request
      if (
        parsed.data.quantityOverride !== undefined ||
        parsed.data.selectedGoal !== undefined ||
        parsed.data.goalText !== undefined
      ) {
        await query(
          `
          UPDATE sandboxes
          SET editable_quantity = COALESCE($1, editable_quantity),
              selected_goal = COALESCE($2, selected_goal),
              goal_text = COALESCE($3, goal_text),
              last_seen_at = NOW()
          WHERE id = $4
          `,
          [
            parsed.data.quantityOverride ?? null,
            parsed.data.selectedGoal ?? null,
            parsed.data.goalText ?? null,
            sandboxId,
          ]
        );
      }

      // Stop any previously paused/running run in this sandbox so runs never collide
      await stopRun(sandboxId, undefined, 'Superseded by a new scenario run in this sandbox.');

      const { runId, waitForCompletion } = await startScenarioRun({
        sandboxId,
        scenarioType: parsed.data.scenarioType,
        stepMode: parsed.data.stepMode,
        quantityOverride: parsed.data.quantityOverride,
        preferredPlan: parsed.data.selectedGoal,
        goalText: parsed.data.goalText,
      });

      if (parsed.data.stepMode) {
        // Wait briefly for the first checkpoint pause (or quick completion)
        await Promise.race([
          waitForCompletion(),
          new Promise((r) => setTimeout(r, 250)),
        ]);
      } else {
        // Wait up to 4s for deterministic/fast runs so response has full confirmed state
        await Promise.race([
          waitForCompletion(),
          new Promise((r) => setTimeout(r, 4000)),
        ]);
      }

      const state = await buildWorkspaceState(sandboxId);
      const run = await getRunSummary(sandboxId, runId);
      res.status(201).json({ runId, run, workspace: state });
    } catch (err) {
      next(err);
    }
  });

  // Get a single run (strictly scoped to caller's sandbox)
  app.get('/api/runs/:runId', async (req, res, next) => {
    try {
      const sandboxId = await resolveOrCreateSandbox(req, res);
      const idCheck = uuidSchema.safeParse(req.params.runId);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid run ID format' });
        return;
      }
      const run = await getRunSummary(sandboxId, idCheck.data);
      if (!run) {
        res.status(404).json({ error: 'Run not found in your sandbox' });
        return;
      }
      res.json(run);
    } catch (err) {
      next(err);
    }
  });

  // Continue a paused step-through checkpoint
  app.post('/api/runs/:runId/step', async (req, res, next) => {
    try {
      const sandboxId = await resolveOrCreateSandbox(req, res);
      const idCheck = uuidSchema.safeParse(req.params.runId);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid run ID format' });
        return;
      }
      const resumed = await resumeStepCheckpoint(sandboxId, idCheck.data);
      if (!resumed) {
        res.status(409).json({
          error: 'Run is not currently paused at a checkpoint in your sandbox.',
        });
        return;
      }
      await new Promise((r) => setTimeout(r, 250));
      const state = await buildWorkspaceState(sandboxId);
      res.json({ resumed: true, workspace: state });
    } catch (err) {
      next(err);
    }
  });

  // Stop active run in caller's sandbox
  app.post('/api/runs/stop', async (req, res, next) => {
    try {
      const sandboxId = await resolveOrCreateSandbox(req, res);
      const requestedRunId =
        typeof req.body?.runId === 'string' && uuidSchema.safeParse(req.body.runId).success
          ? (req.body.runId as string)
          : undefined;
      const result = await stopRun(sandboxId, requestedRunId);
      const state = await buildWorkspaceState(sandboxId);
      res.json({ ...result, workspace: state });
    } catch (err) {
      next(err);
    }
  });

  // Freeze / unfreeze an agent in caller's sandbox
  app.post('/api/agents/:agentId/freeze', async (req, res, next) => {
    try {
      const sandboxId = await resolveOrCreateSandbox(req, res);
      const idCheck = uuidSchema.safeParse(req.params.agentId);
      if (!idCheck.success) {
        res.status(400).json({ error: 'Invalid agent ID format' });
        return;
      }
      const parsed = freezeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Expected { frozen: boolean }' });
        return;
      }

      try {
        const result = await setAgentFrozen(sandboxId, idCheck.data, parsed.data.frozen);
        const state = await buildWorkspaceState(sandboxId);
        res.json({ ...result, workspace: state });
      } catch (err) {
        if (err instanceof Error && err.message.includes('not found')) {
          res.status(404).json({ error: 'Agent not found in your sandbox' });
          return;
        }
        throw err;
      }
    } catch (err) {
      next(err);
    }
  });

  // Cursor polling endpoint for events
  app.get('/api/events', async (req, res, next) => {
    try {
      const sandboxId = await resolveOrCreateSandbox(req, res);
      const afterId = Math.max(0, Number(req.query.afterId ?? 0) || 0);
      const events = await listEventsAfter(sandboxId, afterId, 200);
      const lastEventId = events.length > 0 ? events[events.length - 1]!.id : afterId;
      res.json({ events, lastEventId });
    } catch (err) {
      next(err);
    }
  });

  // Server-Sent Events (SSE) stream with Last-Event-ID / afterId cursor replay
  app.get('/api/events/stream', async (req, res, next) => {
    try {
      const sandboxId = await resolveOrCreateSandbox(req, res);
      const headerLastId = req.header('last-event-id');
      const queryAfterId = typeof req.query.afterId === 'string' ? req.query.afterId : undefined;
      let cursor = Math.max(0, Number(headerLastId ?? queryAfterId ?? 0) || 0);

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const writeEvent = (ev: { id: number; [k: string]: unknown }) => {
        if (ev.id <= cursor) return;
        cursor = ev.id;
        res.write(`id: ${ev.id}\n`);
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      };

      // Replay missed committed events first
      const missed = await listEventsAfter(sandboxId, cursor, 200);
      for (const ev of missed) {
        writeEvent(ev as unknown as { id: number });
      }

      const unsubscribe = subscribeToSandboxEvents(sandboxId, (ev) => {
        writeEvent(ev as unknown as { id: number });
      });

      const keepalive = setInterval(() => {
        res.write(': keepalive\n\n');
      }, 20_000);

      req.on('close', () => {
        clearInterval(keepalive);
        unsubscribe();
        res.end();
      });
    } catch (err) {
      next(err);
    }
  });

  // Never let SPA fallback swallow API 404s
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API route not found' });
  });

  // Serve built React frontend in production / preview
  const clientDistDir = path.resolve(__dirname, '../../dist/client');
  const altClientDistDir = path.resolve(__dirname, '../client');
  const resolvedClientDir = fs.existsSync(path.join(clientDistDir, 'index.html'))
    ? clientDistDir
    : fs.existsSync(path.join(altClientDistDir, 'index.html'))
      ? altClientDistDir
      : null;

  if (resolvedClientDir) {
    app.use(express.static(resolvedClientDir));
    app.get(/^\/(?!api\/|healthz$).*/, (_req, res) => {
      res.sendFile(path.join(resolvedClientDir, 'index.html'));
    });
  }

  // Centralized error handler (never leaks secrets or raw stack traces to clients)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[api] unhandled error:', err instanceof Error ? err.message : err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
