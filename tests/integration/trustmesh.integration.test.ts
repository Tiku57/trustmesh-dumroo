import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/server/app.js';
import { runMigrations } from '../../src/server/db/migrate.js';
import { closePool, query } from '../../src/server/db/pool.js';
import {
  getRunSummary,
  recoverInterruptedRuns,
  setAgentFrozen,
  startScenarioRun,
  stopRun,
} from '../../src/server/runner/orchestrator.js';
import { setPlannerTransportForTests } from '../../src/server/planner/llm.js';
import { MINIMAL_TEST_FIXTURE } from '../../src/shared/ledgerFixture.js';
import type { WorkspaceState } from '../../src/shared/types.js';

const testDbUrl =
  process.env.DATABASE_URL ?? 'postgresql://localhost:5432/trustmesh_test';
process.env.DATABASE_URL = testDbUrl;
process.env.NODE_ENV = 'test';

describe('TrustMesh PostgreSQL integration tests', () => {
  const app = createApp();

  beforeAll(async () => {
    await runMigrations();
  });

  beforeEach(async () => {
    setPlannerTransportForTests(null);
    await query('TRUNCATE TABLE sandboxes CASCADE');
  });

  afterAll(async () => {
    setPlannerTransportForTests(null);
    await closePool();
  });

  it('healthz reports ready database with zero sensitive fields', async () => {
    const res = await request(app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.database).toBe('ready');
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain('DATABASE_URL');
    expect(serialized).not.toContain('PRIVATE KEY');
  });

  it('runs exact $45 -> $60 synthetic fixture with independent SQL audit and anti-farming cap', async () => {
    const agent = request.agent(app);
    const wsRes = await agent.get('/api/workspace');
    expect(wsRes.status).toBe(200);
    const ws = wsRes.body as WorkspaceState;

    // 1. Run exact $45 fixture (2 x $15 + 1 x $20 - $5 = $45, plus duplicate & invalid row)
    const run1 = await startScenarioRun({
      sandboxId: ws.sandboxId,
      scenarioType: 'verified_report',
      quantityOverride: 2,
      customRows: [...MINIMAL_TEST_FIXTURE],
    });
    await run1.waitForCompletion();

    const summary1 = await getRunSummary(ws.sandboxId, run1.runId);
    expect(summary1?.status).toBe('verified');
    expect(summary1?.finalReport?.netRevenueCents).toBe(4500);
    expect(summary1?.finalReport?.validRowCount).toBe(2);
    expect(summary1?.finalReport?.excludedRowCount).toBe(2);
    expect(summary1?.auditorComparison?.passed).toBe(true);
    expect(summary1?.auditorComparison?.expectedNetRevenueCents).toBe(4500);

    // Nova started at 55 -> +5 = 60
    const wsAfter1 = (await agent.get('/api/workspace')).body as WorkspaceState;
    const nova1 = wsAfter1.agents.find((a) => a.handle === 'analyst-nova')!;
    expect(nova1.reputation).toBe(60);

    // 2. Repeat exact identical job between same parties -> verified, but +0 reputation (anti-farming)
    const run1Repeat = await startScenarioRun({
      sandboxId: ws.sandboxId,
      scenarioType: 'verified_report',
      quantityOverride: 2,
      customRows: [...MINIMAL_TEST_FIXTURE],
    });
    await run1Repeat.waitForCompletion();
    const wsAfterRepeat = (await agent.get('/api/workspace')).body as WorkspaceState;
    expect(wsAfterRepeat.agents.find((a) => a.handle === 'analyst-nova')!.reputation).toBe(60);

    // 3. Edit quantity 2 -> 3 => net revenue $60 (6000 cents), new input digest earns +5 -> 65
    const run2 = await startScenarioRun({
      sandboxId: ws.sandboxId,
      scenarioType: 'verified_report',
      quantityOverride: 3,
      customRows: [...MINIMAL_TEST_FIXTURE],
    });
    await run2.waitForCompletion();
    const summary2 = await getRunSummary(ws.sandboxId, run2.runId);
    expect(summary2?.status).toBe('verified');
    expect(summary2?.finalReport?.netRevenueCents).toBe(6000);
    expect(summary2?.finalReport?.excludedRowCount).toBe(2);

    const wsAfter2 = (await agent.get('/api/workspace')).body as WorkspaceState;
    expect(wsAfter2.agents.find((a) => a.handle === 'analyst-nova')!.reputation).toBe(65);
  });

  it('substitutes partner when preferred analyst is frozen, and stops safely when all analysts are frozen', async () => {
    const agent = request.agent(app);
    const ws = (await agent.get('/api/workspace')).body as WorkspaceState;
    const nova = ws.agents.find((a) => a.handle === 'analyst-nova')!;
    const vega = ws.agents.find((a) => a.handle === 'analyst-vega')!;

    // Freeze preferred analyst-nova -> analyst-vega must win
    const freezeNova = await agent
      .post(`/api/agents/${nova.id}/freeze`)
      .send({ frozen: true });
    expect(freezeNova.status).toBe(200);

    const runRes = await agent
      .post('/api/runs')
      .send({ scenarioType: 'verified_report' });
    expect(runRes.status).toBe(201);
    const analystDiscovery = runRes.body.run.discoveries.find(
      (d: { stage: string }) => d.stage === 'analyst'
    );
    expect(analystDiscovery.selectedHandle).toBe('analyst-vega');
    expect(runRes.body.run.status).toBe('verified');

    // Freeze analyst-vega too -> no candidate qualifies, stops safely
    await agent.post(`/api/agents/${vega.id}/freeze`).send({ frozen: true });
    const emptyRes = await agent
      .post('/api/runs')
      .send({ scenarioType: 'verified_report' });
    expect(emptyRes.status).toBe(201);
    expect(emptyRes.body.run.status).toBe('stopped');
    expect(emptyRes.body.run.finalReport).toBeNull();
    expect(emptyRes.body.run.resultCard.policyDecision).toContain('No eligible agent qualified');
  });

  it('blocks Impersonation with zero victim penalty and passing genuine control', async () => {
    const agent = request.agent(app);
    await agent.get('/api/workspace');

    const res = await agent.post('/api/runs').send({ scenarioType: 'impersonation' });
    expect(res.status).toBe(201);
    const run = res.body.run;
    expect(run.status).toBe('rejected');
    expect(run.handoffs).toHaveLength(2);
    expect(run.handoffs[0].verified).toBe(true); // genuine control
    expect(run.handoffs[1].verified).toBe(false); // impersonation attack
    expect(run.resultCard.victimScoreBefore).toBe(run.resultCard.victimScoreAfter);
    expect(run.resultCard.attackerScoreBefore).toBe(run.resultCard.attackerScoreAfter);
  });

  it('blocks all Fake reviews attempts while accepting 1 valid control with +0 trust gain', async () => {
    const agent = request.agent(app);
    await agent.get('/api/workspace');

    const res = await agent.post('/api/runs').send({ scenarioType: 'fake_reviews' });
    expect(res.status).toBe(201);
    const card = res.body.run.resultCard;
    expect(card.details.rejectedCount).toBe(5);
    expect(card.details.acceptedCount).toBe(1);
    expect(card.attackerScoreBefore).toBe(card.attackerScoreAfter);
    expect(card.victimScoreBefore).toBe(card.victimScoreAfter);
  });

  it('catches signed Bad work, penalizes once (-15), computes counterfactual replay, and recovers', async () => {
    const agent = request.agent(app);
    await agent.get('/api/workspace');

    const res = await agent.post('/api/runs').send({ scenarioType: 'bad_work' });
    expect(res.status).toBe(201);
    const run = res.body.run;

    expect(run.status).toBe('verified');
    expect(run.resultCard.attackerScoreBefore).toBe(52);
    expect(run.resultCard.attackerScoreAfter).toBe(37);

    // Signature passed on Mirage's bad report, then recovery published verified report
    const mirageHandoff = run.handoffs.find(
      (h: { stage: string }) => h.stage === 'attempt1_analyst_to_auditor'
    );
    expect(mirageHandoff.verified).toBe(true);
    expect(run.finalReport.netRevenueCents).toBe(10500);

    // Counterfactual replay proves winner flips from analyst-mirage to analyst-vega
    expect(run.replay).toBeTruthy();
    expect(run.replay.winnerChanged).toBe(true);
    expect(run.replay.beforeWinnerHandle).toBe('analyst-mirage');
    expect(run.replay.afterWinnerHandle).toBe('analyst-vega');
  });

  it('prevents late commits when a deliberately pending dependency resolves AFTER Stop run', async () => {
    const agent = request.agent(app);
    const ws = (await agent.get('/api/workspace')).body as WorkspaceState;

    let releasePending!: (value: string) => void;
    let enteredPending!: () => void;
    const pendingReached = new Promise<void>((r) => {
      enteredPending = r;
    });

    // Deliberately pending LLM transport that ignores AbortSignal so we prove DB work-token guard blocks late commit!
    setPlannerTransportForTests(async () => {
      enteredPending();
      return new Promise<string>((resolve) => {
        releasePending = resolve;
      });
    });

    const { runId, waitForCompletion } = await startScenarioRun({
      sandboxId: ws.sandboxId,
      scenarioType: 'verified_report',
    });

    await pendingReached;

    // Persist Stop run BEFORE pending dependency resolves
    const stopResult = await stopRun(ws.sandboxId, runId);
    expect(stopResult.stopped).toBe(true);

    // Now resolve the deliberately pending dependency AFTER cancellation
    releasePending(
      JSON.stringify({
        planType: 'regional_net_revenue',
        metricLabel: 'Late response after stop',
      })
    );
    await waitForCompletion();

    const finalRun = await getRunSummary(ws.sandboxId, runId);
    expect(finalRun?.status).toBe('stopped');
    expect(finalRun?.finalReport).toBeNull();
    expect(finalRun?.handoffs).toHaveLength(0);

    // Verify zero reputation mutation occurred
    const repCount = await query<{ cnt: string }>(
      'SELECT COUNT(*)::text AS cnt FROM reputation_events WHERE run_id = $1',
      [runId]
    );
    expect(Number(repCount.rows[0]!.cnt)).toBe(0);
  });

  it('cancels paused run on Freeze and never resurrects it on Unfreeze', async () => {
    const agent = request.agent(app);
    const ws = (await agent.get('/api/workspace')).body as WorkspaceState;
    const nova = ws.agents.find((a) => a.handle === 'analyst-nova')!;

    const { runId, waitForCompletion } = await startScenarioRun({
      sandboxId: ws.sandboxId,
      scenarioType: 'verified_report',
      stepMode: true,
    });

    // Wait briefly until paused at before_analyst
    await new Promise((r) => setTimeout(r, 200));
    const pausedSummary = await getRunSummary(ws.sandboxId, runId);
    expect(pausedSummary?.status).toBe('paused');

    // Freeze Analyst Nova -> cancels active run
    const freezeRes = await setAgentFrozen(ws.sandboxId, nova.id, true);
    expect(freezeRes.cancelledRunId).toBe(runId);
    await waitForCompletion();

    // Unfreeze Analyst Nova -> run MUST remain permanently stopped
    await setAgentFrozen(ws.sandboxId, nova.id, false);
    const afterUnfreeze = await getRunSummary(ws.sandboxId, runId);
    expect(afterUnfreeze?.status).toBe('stopped');
    expect(afterUnfreeze?.finalReport).toBeNull();
  });

  it('recovers interrupted runs cleanly on server boot and falls back on malformed model output', async () => {
    const agent = request.agent(app);
    const ws = (await agent.get('/api/workspace')).body as WorkspaceState;

    // 1. Model failure -> explicit deterministic fallback
    setPlannerTransportForTests(async () => 'NOT VALID JSON {{{');
    const fallbackRun = await startScenarioRun({
      sandboxId: ws.sandboxId,
      scenarioType: 'verified_report',
    });
    await fallbackRun.waitForCompletion();
    const fallbackSummary = await getRunSummary(ws.sandboxId, fallbackRun.runId);
    expect(fallbackSummary?.status).toBe('verified');
    expect(fallbackSummary?.plan?.mode).toBe('deterministic');
    expect(fallbackSummary?.plan?.providerNote).toContain('Deterministic fallback');

    // 2. Simulate an interrupted run left in 'running' state before restart
    setPlannerTransportForTests(null);
    await query(
      `UPDATE runs SET status = 'running', completed_at = NULL WHERE id = $1`,
      [fallbackRun.runId]
    );
    const recoveredCount = await recoverInterruptedRuns();
    expect(recoveredCount).toBe(1);
    const recoveredRun = await getRunSummary(ws.sandboxId, fallbackRun.runId);
    expect(recoveredRun?.status).toBe('interrupted');
  });

  it('isolates simultaneous visitor sandboxes and leaks zero private key material', async () => {
    const judgeA = request.agent(app);
    const judgeB = request.agent(app);

    const wsA = (await judgeA.get('/api/workspace')).body as WorkspaceState;
    const wsB = (await judgeB.get('/api/workspace')).body as WorkspaceState;
    expect(wsA.sandboxId).not.toBe(wsB.sandboxId);

    // Ensure no secret or key leakage in workspace payload
    const rawJson = JSON.stringify(wsA);
    expect(rawJson).not.toContain('BEGIN PRIVATE KEY');
    expect(rawJson).not.toContain('encrypted_private_key');
    expect(rawJson).not.toContain('encryptedPrivateKey');

    // Judge A runs Bad work & freezes Nova; Judge B must be completely unaffected
    const runA = await judgeA.post('/api/runs').send({ scenarioType: 'bad_work' });
    expect(runA.status).toBe(201);
    const novaA = wsA.agents.find((a) => a.handle === 'analyst-nova')!;
    await judgeA.post(`/api/agents/${novaA.id}/freeze`).send({ frozen: true });

    // Judge B cannot read Judge A's run or freeze Judge A's agent
    const crossRead = await judgeB.get(`/api/runs/${runA.body.runId}`);
    expect(crossRead.status).toBe(404);
    const crossFreeze = await judgeB
      .post(`/api/agents/${novaA.id}/freeze`)
      .send({ frozen: false });
    expect(crossFreeze.status).toBe(404);

    // Judge B's workspace remains untouched
    const wsBAfter = (await judgeB.get('/api/workspace')).body as WorkspaceState;
    expect(wsBAfter.activeRun).toBeNull();
    expect(wsBAfter.agents.find((a) => a.handle === 'analyst-nova')!.isFrozen).toBe(false);
    expect(wsBAfter.agents.find((a) => a.handle === 'analyst-mirage')!.reputation).toBe(52);
  });

  it('enforces PostgreSQL nonce uniqueness and ordered event cursor deduplication', async () => {
    const agent = request.agent(app);
    const ws = (await agent.get('/api/workspace')).body as WorkspaceState;

    const runRes = await agent.post('/api/runs').send({ scenarioType: 'verified_report' });
    expect(runRes.status).toBe(201);

    // 1. Database UNIQUE constraint on handoffs.nonce must reject a replayed nonce
    const handoffRow = await query<{
      run_id: string;
      sandbox_id: string;
      sender_agent_id: string;
      claimed_sender_id: string;
      recipient_agent_id: string;
      nonce: string;
    }>(
      'SELECT run_id, sandbox_id, sender_agent_id, claimed_sender_id, recipient_agent_id, nonce FROM handoffs WHERE run_id = $1 LIMIT 1',
      [runRes.body.runId]
    );
    const h = handoffRow.rows[0]!;
    await expect(
      query(
        `
        INSERT INTO handoffs (
          id, run_id, sandbox_id, stage, sender_agent_id, claimed_sender_id, recipient_agent_id,
          action, artifact_kind, artifact_digest, timestamp_iso, nonce, signature_b64, verified, verifier_reason
        )
        VALUES (gen_random_uuid(), $1, $2, 'replay_test', $3, $4, $5, 'dispatch_handoff', 'test', 'abc', NOW()::text, $6, 'sig', true, 'replay')
        `,
        [h.run_id, h.sandbox_id, h.sender_agent_id, h.claimed_sender_id, h.recipient_agent_id, h.nonce]
      )
    ).rejects.toThrow();

    // 2. Cursor polling with afterId returns strictly newer events with zero duplicates
    const allEv = await agent.get('/api/events?afterId=0');
    expect(allEv.status).toBe(200);
    const ids = (allEv.body.events as Array<{ id: number }>).map((e) => e.id);
    expect(ids.length).toBeGreaterThan(3);
    expect(new Set(ids).size).toBe(ids.length);

    const midId = ids[Math.floor(ids.length / 2)]!;
    const afterMid = await agent.get(`/api/events?afterId=${midId}`);
    const afterIds = (afterMid.body.events as Array<{ id: number }>).map((e) => e.id);
    expect(afterIds.every((id) => id > midId)).toBe(true);
    expect(afterIds).toEqual(ids.filter((id) => id > midId));
    expect(ws.sandboxId).toBeTruthy();
  });
});
