/**
 * Local test-only server harness for browser pending-work cancellation regression tests.
 * Uses the existing `setPlannerTransportForTests` hook — NEVER adds any production endpoint.
 * Strictly requires an isolated local `_test` / `-test` database URL.
 */
import http from 'node:http';
import readline from 'node:readline';
import { createApp } from '../../../src/server/app.js';
import { runMigrations } from '../../../src/server/db/migrate.js';
import { closePool } from '../../../src/server/db/pool.js';
import { setPlannerTransportForTests } from '../../../src/server/planner/llm.js';

function assertIsolatedTestDb(urlStr: string | undefined): string {
  if (!urlStr || urlStr.trim() === '') {
    throw new Error('TEST_DATABASE_URL is required for delayedHarnessServer');
  }
  const parsed = new URL(urlStr);
  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\//, '');
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (!isLocal || (!dbName.endsWith('_test') && !dbName.endsWith('-test'))) {
    throw new Error(`Refusing non-isolated test DB: host=${host}, db=${dbName}`);
  }
  return urlStr;
}

type HarnessMode = 'instant' | 'hold_steward' | 'hold_analyst';

let mode: HarnessMode = 'instant';
const pendingReleases: Array<() => void> = [];

function emitLine(obj: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

function waitForRelease(): Promise<void> {
  return new Promise<void>((resolve) => {
    pendingReleases.push(resolve);
  });
}

async function main() {
  const testDbUrl = assertIsolatedTestDb(process.env.TEST_DATABASE_URL);
  process.env.DATABASE_URL = testDbUrl;

  await runMigrations();

  setPlannerTransportForTests(async (prompt: string) => {
    const isCommentary = prompt.includes('qualitative business-takeaway');

    if (!isCommentary) {
      if (mode === 'hold_steward') {
        emitLine({ event: 'steward_pending' });
        // Deliberately wait for explicit test release (even after AbortSignal fires)
        // so the test proves resolving the late dependency AFTER Stop commits nothing.
        await waitForRelease();
        emitLine({ event: 'steward_resolved' });
      }
      return JSON.stringify({
        supported: true,
        planType: 'regional_net_revenue',
        interpretedGoal: 'Aggregate net revenue by region and identify the top region.',
        metricLabel: 'Net revenue by region & top region',
      });
    }

    if (mode === 'hold_analyst') {
      emitLine({ event: 'analyst_pending' });
      await waitForRelease();
      emitLine({ event: 'analyst_resolved' });
    }
    return JSON.stringify({
      commentary: 'North led regional performance with strong order execution.',
    });
  });

  const app = createApp();
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  emitLine({ event: 'ready', url: `http://127.0.0.1:${port}` });

  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    try {
      const msg = JSON.parse(line) as { cmd?: string; mode?: HarnessMode };
      if (msg.cmd === 'mode' && msg.mode) {
        mode = msg.mode;
        emitLine({ event: 'mode_set', mode });
      } else if (msg.cmd === 'release') {
        const list = pendingReleases.splice(0, pendingReleases.length);
        for (const fn of list) fn();
        emitLine({ event: 'released', count: list.length });
      } else if (msg.cmd === 'shutdown') {
        server.close(async () => {
          setPlannerTransportForTests(null);
          await closePool();
          process.exit(0);
        });
      }
    } catch {
      // Ignore invalid stdin control message
    }
  });
}

main().catch(async (err) => {
  process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
  await closePool().catch(() => undefined);
  process.exit(1);
});
