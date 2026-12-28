import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';

const IS_REMOTE_PROD = Boolean(process.env.E2E_BASE_URL);
const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ?? 'postgresql://localhost:5432/trustmesh_test';

interface HarnessController {
  baseUrl: string;
  setMode: (mode: 'instant' | 'hold_steward' | 'hold_analyst') => Promise<void>;
  releasePending: () => Promise<void>;
  waitForEvent: (eventName: string, timeoutMs?: number) => Promise<Record<string, unknown>>;
  close: () => Promise<void>;
}

async function startDelayedHarness(): Promise<HarnessController> {
  const harnessScript = path.resolve(
    process.cwd(),
    'tests/e2e/helpers/delayedHarnessServer.ts'
  );
  const child: ChildProcessWithoutNullStreams = spawn(
    process.platform === 'win32' ? 'npx.cmd' : 'npx',
    ['tsx', harnessScript],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        TEST_DATABASE_URL: TEST_DB_URL,
        DATABASE_URL: TEST_DB_URL,
        NODE_ENV: 'test',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  );

  const eventQueue: Array<Record<string, unknown>> = [];
  const waiters: Array<{
    eventName: string;
    resolve: (ev: Record<string, unknown>) => void;
    reject: (err: Error) => void;
  }> = [];

  let stderrBuf = '';
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString();
  });

  let stdoutBuf = '';
  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString();
    let idx: number;
    while ((idx = stdoutBuf.indexOf('\n')) !== -1) {
      const line = stdoutBuf.slice(0, idx).trim();
      stdoutBuf = stdoutBuf.slice(idx + 1);
      if (!line.startsWith('{')) continue;
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        const waiterIdx = waiters.findIndex((w) => w.eventName === parsed.event);
        if (waiterIdx !== -1) {
          const [w] = waiters.splice(waiterIdx, 1);
          w!.resolve(parsed);
        } else {
          eventQueue.push(parsed);
        }
      } catch {
        // Ignore non-JSON log line
      }
    }
  });

  const waitForEvent = (
    eventName: string,
    timeoutMs = 15_000
  ): Promise<Record<string, unknown>> => {
    const existingIdx = eventQueue.findIndex((e) => e.event === eventName);
    if (existingIdx !== -1) {
      const [ev] = eventQueue.splice(existingIdx, 1);
      return Promise.resolve(ev!);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = waiters.findIndex((w) => w.resolve === resolve);
        if (idx !== -1) waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for harness event "${eventName}". stderr: ${stderrBuf}`));
      }, timeoutMs);
      waiters.push({
        eventName,
        resolve: (ev) => {
          clearTimeout(timer);
          resolve(ev);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
    });
  };

  const sendCmd = (obj: Record<string, unknown>) => {
    child.stdin.write(`${JSON.stringify(obj)}\n`);
  };

  const readyEv = await waitForEvent('ready', 20_000);
  const baseUrl = String(readyEv.url);

  return {
    baseUrl,
    setMode: async (mode) => {
      sendCmd({ cmd: 'mode', mode });
      await waitForEvent('mode_set', 5_000);
    },
    releasePending: async () => {
      sendCmd({ cmd: 'release' });
      await waitForEvent('released', 5_000);
    },
    waitForEvent,
    close: async () => {
      sendCmd({ cmd: 'shutdown' });
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          child.kill('SIGTERM');
          resolve();
        }, 3000);
        child.once('exit', () => {
          clearTimeout(t);
          resolve();
        });
      });
    },
  };
}

test.describe('P0 browser pending-work Kill Switch & Freeze regression (isolated local test harness)', () => {
  test.skip(IS_REMOTE_PROD, 'Delayed test-transport harness only runs locally against isolated TEST_DATABASE_URL');

  let harness: HarnessController;

  test.beforeAll(async () => {
    harness = await startDelayedHarness();
  });

  test.afterAll(async () => {
    if (harness) await harness.close();
  });

  test('enables Stop run and Freeze during a genuinely pending automatic workflow, stops via browser, and blocks late completion', async ({
    page,
  }) => {
    await harness.setMode('hold_steward');
    await page.goto(harness.baseUrl);
    await expect(page.getByTestId('network-topology')).toBeVisible();

    // Confirm automatic mode (Step through handoffs unchecked)
    await expect(page.getByLabel('Step through handoffs')).not.toBeChecked();

    // Click Run verified report -> backend enters running and blocks in pending Steward planner
    await page.getByRole('button', { name: 'Run verified report', exact: true }).click();
    await harness.waitForEvent('steward_pending');

    // Verify backend status is genuinely 'running' while POST /api/runs is still pending
    const runningWorkspace = await page.evaluate(async () => {
      const res = await fetch('/api/workspace');
      return res.json();
    });
    expect(runningWorkspace.activeRun?.status).toBe('running');

    // P0 assertion: BOTH Stop run and Freeze Analyst Nova MUST be enabled while automatic execution is pending!
    const stopBtn = page.getByRole('button', { name: 'Stop run' });
    const freezeNovaBtn = page.getByRole('button', { name: 'Freeze Analyst Nova' });
    await expect(stopBtn).toBeEnabled();
    await expect(freezeNovaBtn).toBeEnabled();

    // Duplicate scenario start remains disabled while pending
    await expect(
      page.getByRole('button', { name: 'Run verified report', exact: true })
    ).toBeDisabled();

    // Click Stop run directly from the real browser UI
    await stopBtn.click();
    await expect(page.getByTestId('scenario-result-card')).toContainText('Run stopped by human control');
    await expect(page.getByTestId('run-outcome-strip')).toContainText('Stopped by human control');

    // Confirm authoritative server-side stopped status
    const stoppedWorkspace = await page.evaluate(async () => {
      const res = await fetch('/api/workspace');
      return res.json();
    });
    expect(stoppedWorkspace.activeRun?.status).toBe('stopped');
    expect(stoppedWorkspace.activeRun?.finalReport).toBeNull();

    // Now allow the earlier pending dependency to resolve AFTER cancellation!
    await harness.releasePending();
    await harness.waitForEvent('steward_resolved');
    await page.waitForTimeout(500);

    // Confirm ZERO late report publication and ZERO unauthorized reputation change
    const afterLateResolve = await page.evaluate(async () => {
      const res = await fetch('/api/workspace');
      return res.json();
    });
    expect(afterLateResolve.activeRun?.status).toBe('stopped');
    expect(afterLateResolve.activeRun?.finalReport).toBeNull();
    const novaAfter = afterLateResolve.agents.find((a: { handle: string }) => a.handle === 'analyst-nova');
    const auditorAfter = afterLateResolve.agents.find((a: { handle: string }) => a.handle === 'auditor-veritas');
    expect(novaAfter.reputation).toBe(55);
    expect(auditorAfter.reputation).toBe(50);

    // UI remains stopped and persists across full page refresh
    await expect(page.getByTestId('scenario-result-card')).toContainText('Run stopped by human control');
    await expect(page.getByTestId('verified-report-section')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('scenario-result-card')).toContainText('Run stopped by human control');
    await expect(page.getByTestId('verified-report-section')).toHaveCount(0);
  });

  test('allows Freeze Analyst Nova during an assigned pending Analyst stage, cancels run, and blocks late completion', async ({
    page,
  }) => {
    await harness.setMode('hold_analyst');
    await page.goto(harness.baseUrl);
    await expect(page.getByTestId('network-topology')).toBeVisible();

    // Click Run verified report -> Steward completes, assigns Analyst Nova, and Analyst commentary holds pending
    await page.getByRole('button', { name: 'Run verified report', exact: true }).click();
    await harness.waitForEvent('analyst_pending');

    // Confirm backend is running and Freeze Analyst Nova + Stop run are BOTH enabled
    const runningWorkspace = await page.evaluate(async () => {
      const res = await fetch('/api/workspace');
      return res.json();
    });
    expect(runningWorkspace.activeRun?.status).toBe('running');
    await expect(page.getByRole('button', { name: 'Stop run' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Freeze Analyst Nova' })).toBeEnabled();

    // Click Freeze Analyst Nova directly from the browser while assigned work is in flight
    await page.getByRole('button', { name: 'Freeze Analyst Nova' }).click();
    await expect(page.getByRole('button', { name: 'Unfreeze Analyst Nova' })).toBeVisible();
    await expect(page.getByTestId('scenario-result-card')).toContainText('Run stopped by human control');

    // Allow the earlier pending Analyst commentary dependency to resolve AFTER freeze!
    await harness.releasePending();
    await harness.waitForEvent('analyst_resolved');
    await page.waitForTimeout(500);

    // Confirm no late report committed, no reputation change, and freeze + stopped persist across reload
    const afterLateResolve = await page.evaluate(async () => {
      const res = await fetch('/api/workspace');
      return res.json();
    });
    expect(afterLateResolve.activeRun?.status).toBe('stopped');
    expect(afterLateResolve.activeRun?.finalReport).toBeNull();
    const novaAfter = afterLateResolve.agents.find((a: { handle: string }) => a.handle === 'analyst-nova');
    expect(novaAfter.isFrozen).toBe(true);
    expect(novaAfter.reputation).toBe(55);

    await page.reload();
    await expect(page.getByRole('button', { name: 'Unfreeze Analyst Nova' })).toBeVisible();
    await expect(page.getByTestId('scenario-result-card')).toContainText('Run stopped by human control');
    await expect(page.getByTestId('verified-report-section')).toHaveCount(0);
  });

  test('preserves normal automatic completion, rapid double-click protection, and step-through checkpoints', async ({
    page,
  }) => {
    await harness.setMode('instant');
    await page.goto(harness.baseUrl);

    let postRunCount = 0;
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().endsWith('/api/runs')) {
        postRunCount += 1;
      }
    });

    // Rapid double click triggers at most one scenario request
    const runBtn = page.getByRole('button', { name: 'Run verified report', exact: true });
    await runBtn.dblclick();
    await expect(page.getByTestId('verified-net-revenue')).toHaveText('$105.00');
    expect(postRunCount).toBe(1);

    // Step-through checkpoint still pauses and resumes cleanly
    await page.getByLabel('Step through handoffs').check();
    await runBtn.click();
    await expect(page.getByTestId('checkpoint-banner')).toBeVisible();
    await page.getByTestId('checkpoint-banner').getByRole('button', { name: 'Continue next step' }).click();
    await expect(page.getByTestId('checkpoint-banner')).toBeVisible();
    await page.getByTestId('checkpoint-banner').getByRole('button', { name: 'Stop run' }).click();
    await expect(page.getByTestId('scenario-result-card')).toContainText('Run stopped by human control');
  });
});
