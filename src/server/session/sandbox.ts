import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { getConfig } from '../config.js';
import { query, withTransaction } from '../db/pool.js';
import { seedSandboxAgentsTx } from '../registry/seed.js';
import { POLICY } from '../../shared/policy.js';
import { appendEvent } from '../events/bus.js';
import { decryptPrivateKey } from '../identity/crypto.js';

const COOKIE_NAME = 'trustmesh_sid';

// Simple per-sandbox sliding window rate limiter (in-memory, single-server boundary)
const runTimestampsBySandbox = new Map<string, number[]>();

export function checkSandboxRateLimit(sandboxId: string): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  const now = Date.now();
  const windowStart = now - POLICY.RATE_LIMIT_WINDOW_MS;
  const list = (runTimestampsBySandbox.get(sandboxId) ?? []).filter((ts) => ts > windowStart);

  if (list.length >= POLICY.RATE_LIMIT_MAX_RUNS_PER_WINDOW) {
    const oldest = list[0] ?? now;
    const retryAfterMs = Math.max(1000, oldest + POLICY.RATE_LIMIT_WINDOW_MS - now);
    runTimestampsBySandbox.set(sandboxId, list);
    return { allowed: false, retryAfterSeconds: Math.ceil(retryAfterMs / 1000) };
  }

  list.push(now);
  runTimestampsBySandbox.set(sandboxId, list);
  return { allowed: true, retryAfterSeconds: 0 };
}

function hashSessionToken(token: string): string {
  const { sessionSecret } = getConfig();
  return crypto.createHmac('sha256', sessionSecret).update(token).digest('hex');
}

function setSessionCookie(res: Response, rawToken: string): void {
  const { nodeEnv } = getConfig();
  res.cookie(COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: nodeEnv === 'production',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

async function createFreshSandbox(res: Response, note?: string): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const sandboxId = crypto.randomUUID();

  await withTransaction(async (client) => {
    await client.query(
      `
      INSERT INTO sandboxes (id, session_token_hash, editable_quantity, selected_goal, goal_text)
      VALUES ($1, $2, 2, 'regional_net_revenue', 'Compute net revenue by region and identify the top region.')
      `,
      [sandboxId, tokenHash]
    );
    await seedSandboxAgentsTx(client, sandboxId);
    await appendEvent(
      {
        sandboxId,
        eventType: 'sandbox_initialized',
        summary:
          note ??
          'Provisioned isolated synthetic sandbox with separate Ed25519 keys for all agents.',
        payload: { sandboxId },
      },
      client
    );
  });

  setSessionCookie(res, rawToken);
  return sandboxId;
}

export async function resolveOrCreateSandbox(req: Request, res: Response): Promise<string> {
  const existingToken = typeof req.cookies?.[COOKIE_NAME] === 'string'
    ? (req.cookies[COOKIE_NAME] as string)
    : null;

  if (existingToken && existingToken.length >= 20) {
    const tokenHash = hashSessionToken(existingToken);
    const found = await query<{ id: string }>(
      'SELECT id FROM sandboxes WHERE session_token_hash = $1',
      [tokenHash]
    );
    const sandbox = found.rows[0];
    if (sandbox) {
      // Verify server encryption key can still decrypt this sandbox's persisted agent keys.
      // If KEY_ENCRYPTION_SECRET rotated across restarts, invalidate old session and provision fresh identities.
      const keyCheck = await query<{ encrypted_private_key: string }>(
        'SELECT encrypted_private_key FROM agents WHERE sandbox_id = $1 LIMIT 1',
        [sandbox.id]
      );
      let keysReadable = true;
      if (keyCheck.rows[0]) {
        try {
          decryptPrivateKey(keyCheck.rows[0].encrypted_private_key);
        } catch {
          keysReadable = false;
        }
      }

      if (keysReadable) {
        await query('UPDATE sandboxes SET last_seen_at = NOW() WHERE id = $1', [sandbox.id]);
        return sandbox.id;
      }

      // Key rotation detected -> invalidate old sandbox cleanly and issue a new one
      await query('DELETE FROM sandboxes WHERE id = $1', [sandbox.id]);
      return createFreshSandbox(
        res,
        'Server key rotation detected: invalidated previous sandbox session and provisioned fresh Ed25519 agent identities.'
      );
    }
  }

  return createFreshSandbox(res);
}

export async function resetVisitorSandbox(
  currentSandboxId: string,
  res: Response
): Promise<string> {
  await query('DELETE FROM sandboxes WHERE id = $1', [currentSandboxId]);
  runTimestampsBySandbox.delete(currentSandboxId);
  return createFreshSandbox(
    res,
    'Reset visitor sandbox: cleared runs, reputation history, and generated fresh Ed25519 keys.'
  );
}
