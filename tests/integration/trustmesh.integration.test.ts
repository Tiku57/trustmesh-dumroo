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

function resolveSafeTestDatabaseUrl(): string {
  const urlStr = process.env.TEST_DATABASE_URL?.trim();
  if (!urlStr) {
    throw new Error(
      'Refusing to run destructive integration tests: TEST_DATABASE_URL must be explicitly set to an isolated disposable test database.'
    );
  }
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run destructive integration tests in production NODE_ENV.');
  }

  const parsed = new URL(urlStr);
  const host = parsed.hostname.toLowerCase();
  const dbName = parsed.pathname.replace(/^\//, '').toLowerCase();

  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const isBlockedCloudHost =
    host.includes('neon.tech') ||
    host.includes('render.com') ||
    host.includes('amazonaws.com') ||
    host.includes('supabase.co');

  if (!isLocalHost || isBlockedCloudHost) {
    throw new Error(
      `Refusing to run destructive integration tests against non-local database host "${host}".`
    );
  }
  if (!dbName.endsWith('_test') && !dbName.endsWith('-test')) {
    throw new Error(
      `Refusing to truncate database "${dbName}": test database name must end with "_test" or "-test".`
    );
  }
  return urlStr;
}

const safeTestDbUrl = resolveSafeTestDatabaseUrl();
process.env.DATABASE_URL = safeTestDbUrl;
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
        supported: true,
        planType: 'regional_net_revenue',
        interpretedGoal: 'Late response after stop.',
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

  it('P0.1: Impersonation reports inconclusive when victim is frozen so genuine control fails', async () => {
    const agent = request.agent(app);
    const ws = (await agent.get('/api/workspace')).body as WorkspaceState;
    const nova = ws.agents.find((a) => a.handle === 'analyst-nova')!;

    await agent.post(`/api/agents/${nova.id}/freeze`).send({ frozen: true });
    const res = await agent.post('/api/runs').send({ scenarioType: 'impersonation' });
    expect(res.status).toBe(201);
    expect(res.body.run.status).toBe('stopped');
    expect(res.body.run.resultCard.headline).toContain('inconclusive');
    expect(res.body.run.resultCard.details.defenseStatus).toBe('inconclusive');
  });

  it('P0.2: Fake reviews uses alternate eligible analyst when Nova is frozen, and fails honestly when all honest analysts are frozen', async () => {
    const agent = request.agent(app);
    const ws = (await agent.get('/api/workspace')).body as WorkspaceState;
    const nova = ws.agents.find((a) => a.handle === 'analyst-nova')!;
    const vega = ws.agents.find((a) => a.handle === 'analyst-vega')!;

    // Freeze Nova -> Fake reviews must mint a real receipt with Analyst Vega and target Vega for control review
    await agent.post(`/api/agents/${nova.id}/freeze`).send({ frozen: true });
    const resVega = await agent.post('/api/runs').send({ scenarioType: 'fake_reviews' });
    expect(resVega.status).toBe(201);
    expect(resVega.body.run.resultCard.details.defenseStatus).toBe('passed');
    expect(resVega.body.run.resultCard.victimName).toContain('Analyst Vega');
    expect(resVega.body.run.resultCard.details.rejectedCount).toBe(5);
    expect(resVega.body.run.resultCard.details.acceptedCount).toBe(1);

    // Freeze Vega too -> no receipt can be produced, must report honest prerequisite failure
    await agent.post(`/api/agents/${vega.id}/freeze`).send({ frozen: true });
    const resNone = await agent.post('/api/runs').send({ scenarioType: 'fake_reviews' });
    expect(resNone.status).toBe(201);
    expect(resNone.body.run.status).toBe('stopped');
    expect(resNone.body.run.resultCard.headline).toContain('prerequisite failed');
  });

  it('P0.3 & P1.1: Human freeze survives Bad work (never unfrozen) and registry availability is never mutated', async () => {
    const agent = request.agent(app);
    const ws = (await agent.get('/api/workspace')).body as WorkspaceState;
    const mirage = ws.agents.find((a) => a.handle === 'analyst-mirage')!;
    const vega = ws.agents.find((a) => a.handle === 'analyst-vega')!;

    // Freeze Mirage -> Bad work must respect human freeze and keep Mirage frozen
    await agent.post(`/api/agents/${mirage.id}/freeze`).send({ frozen: true });
    const blockedRes = await agent.post('/api/runs').send({ scenarioType: 'bad_work' });
    expect(blockedRes.status).toBe(201);
    expect(blockedRes.body.run.status).toBe('stopped');
    expect(blockedRes.body.run.resultCard.headline).toContain('prerequisite not met');

    const wsAfter = (await agent.get('/api/workspace')).body as WorkspaceState;
    expect(wsAfter.agents.find((a) => a.handle === 'analyst-mirage')!.isFrozen).toBe(true);

    // Unfreeze Mirage, mark Vega unavailable in DB, run Bad work -> Vega availability must remain 'unavailable' (never overwritten!)
    await agent.post(`/api/agents/${mirage.id}/freeze`).send({ frozen: false });
    await query(`UPDATE agents SET availability = 'unavailable' WHERE id = $1`, [vega.id]);
    const bwRes = await agent.post('/api/runs').send({ scenarioType: 'bad_work' });
    expect(bwRes.status).toBe(201);
    expect(bwRes.body.run.status).toBe('verified');

    const vegaRow = await query<{ availability: string }>(
      'SELECT availability FROM agents WHERE id = $1',
      [vega.id]
    );
    expect(vegaRow.rows[0]!.availability).toBe('unavailable');
  });

  it('P0.4: Bad work reports honest partial outcome when all honest analysts are frozen, and incomplete when auditor is frozen', async () => {
    const agent = request.agent(app);
    const ws = (await agent.get('/api/workspace')).body as WorkspaceState;
    const nova = ws.agents.find((a) => a.handle === 'analyst-nova')!;
    const vega = ws.agents.find((a) => a.handle === 'analyst-vega')!;
    const auditor = ws.agents.find((a) => a.handle === 'auditor-veritas')!;

    // 1. Freeze both honest analysts -> Mirage caught & penalized, report withheld, recovery does NOT complete
    await agent.post(`/api/agents/${nova.id}/freeze`).send({ frozen: true });
    await agent.post(`/api/agents/${vega.id}/freeze`).send({ frozen: true });

    const partialRes = await agent.post('/api/runs').send({ scenarioType: 'bad_work' });
    expect(partialRes.status).toBe(201);
    expect(partialRes.body.run.status).toBe('rejected');
    expect(partialRes.body.run.finalReport).toBeNull();
    expect(partialRes.body.run.resultCard.headline).toContain('recovery did not complete');
    expect(partialRes.body.run.resultCard.attackerScoreBefore).toBe(52);
    expect(partialRes.body.run.resultCard.attackerScoreAfter).toBe(37);

    // 2. Freeze auditor -> Bad work cannot audit and stops honestly as incomplete (no fake $0 totals)
    await agent.post(`/api/agents/${auditor.id}/freeze`).send({ frozen: true });
    const noAuditorRes = await agent.post('/api/runs').send({ scenarioType: 'bad_work' });
    expect(noAuditorRes.status).toBe(201);
    expect(noAuditorRes.body.run.status).toBe('stopped');
    expect(noAuditorRes.body.run.resultCard.headline).toContain('incomplete');
    expect(noAuditorRes.body.run.resultCard.headline).not.toContain('$0.00');
  });

  it('P1.2: Typed refund question resolves refund_impact_by_region, updates resolved plan digest, and rejects unsupported questions honestly', async () => {
    const agent = request.agent(app);
    await agent.get('/api/workspace');

    // 1. Default revenue question -> regional_net_revenue, Nova 55 -> 60
    const revRes = await agent.post('/api/runs').send({
      scenarioType: 'verified_report',
      selectedGoal: 'auto',
      goalText: 'Which region generated the highest net sales revenue?',
    });
    expect(revRes.status).toBe(201);
    expect(revRes.body.run.status).toBe('verified');
    expect(revRes.body.run.plan.planType).toBe('regional_net_revenue');
    expect(revRes.body.run.finalReport.planType).toBe('regional_net_revenue');

    const wsAfterRev = (await agent.get('/api/workspace')).body as WorkspaceState;
    expect(wsAfterRev.agents.find((a) => a.handle === 'analyst-nova')!.reputation).toBe(60);

    // 2. Typed refund question on same ledger -> refund_impact_by_region (distinct resolved plan digest -> Nova 60 -> 65!)
    const refRes = await agent.post('/api/runs').send({
      scenarioType: 'verified_report',
      selectedGoal: 'auto',
      goalText: 'Show refund rates and refund impact across regions',
    });
    expect(refRes.status).toBe(201);
    expect(refRes.body.run.status).toBe('verified');
    expect(refRes.body.run.plan.planType).toBe('refund_impact_by_region');
    expect(refRes.body.run.finalReport.planType).toBe('refund_impact_by_region');
    expect(refRes.body.run.finalReport.narrative).toContain('Highest refund impact is in West');

    const wsAfterRef = (await agent.get('/api/workspace')).body as WorkspaceState;
    expect(wsAfterRef.agents.find((a) => a.handle === 'analyst-nova')!.reputation).toBe(65);

    // 3. Re-phrased refund question resolving to the SAME plan on same ledger -> +0 anti-farming cap!
    const refRepeat = await agent.post('/api/runs').send({
      scenarioType: 'verified_report',
      selectedGoal: 'auto',
      goalText: 'Which region has the worst returns and refunds?',
    });
    expect(refRepeat.status).toBe(201);
    expect(refRepeat.body.run.plan.planType).toBe('refund_impact_by_region');
    const wsAfterRefRepeat = (await agent.get('/api/workspace')).body as WorkspaceState;
    expect(wsAfterRefRepeat.agents.find((a) => a.handle === 'analyst-nova')!.reputation).toBe(65);

    // 4. Unsupported question -> stops cleanly, zero report, zero score change
    const unsupRes = await agent.post('/api/runs').send({
      scenarioType: 'verified_report',
      selectedGoal: 'auto',
      goalText: 'Predict Q4 stock prices for our competitors',
    });
    expect(unsupRes.status).toBe(201);
    expect(unsupRes.body.run.status).toBe('stopped');
    expect(unsupRes.body.run.plan.supported).toBe(false);
    expect(unsupRes.body.run.plan.planType).toBeNull();
    expect(unsupRes.body.run.finalReport).toBeNull();
    expect(unsupRes.body.run.handoffs).toHaveLength(0);
    expect(unsupRes.body.run.resultCard.headline).toContain('unsupported business question');
  });

  it('P1.1 & P1.4: Live AI planning works when model returns valid plan, while contradictory AI commentary is discarded in favor of verified deterministic summary', async () => {
    const agent = request.agent(app);
    await agent.get('/api/workspace');

    let callIdx = 0;
    setPlannerTransportForTests(async () => {
      callIdx += 1;
      if (callIdx === 1) {
        return JSON.stringify({
          supported: true,
          planType: 'refund_impact_by_region',
          interpretedGoal: 'Evaluate refund totals and refund rate by region.',
          metricLabel: 'Regional refund impact',
        });
      }
      // Return contradictory commentary claiming fake $999.00 and wrong top region
      return JSON.stringify({
        commentary: 'West is the top region with $999.00 in verified net revenue.',
      });
    });

    const res = await agent.post('/api/runs').send({
      scenarioType: 'verified_report',
      selectedGoal: 'auto',
      goalText: 'Check where refunds are concentrated',
    });
    expect(res.status).toBe(201);
    expect(res.body.run.status).toBe('verified');
    expect(res.body.run.plan.mode).toBe('llm');
    expect(res.body.run.plan.planType).toBe('refund_impact_by_region');
    expect(res.body.run.finalReport.narrativeMode).toBe('deterministic');
    expect(res.body.run.finalReport.narrative).toContain('$105.00');
    expect(res.body.run.finalReport.aiCommentary).toBeNull();
    expect(res.body.run.finalReport.aiCommentaryMode).toBe('rejected_fallback');
  });

  it('P1.1 planner regression: population & profit-margin questions halt with 0 report/reputation while "Return net sales by region" resolves regional_net_revenue', async () => {
    const agent = request.agent(app);
    const wsBefore = (await agent.get('/api/workspace')).body as WorkspaceState;
    const novaRepBefore = wsBefore.agents.find((a) => a.handle === 'analyst-nova')!.reputation;

    for (const q of [
      'What is the population of each region?',
      'Which region had the highest profit margin?',
      'Show customer demographics by region',
      'What are the inventory levels by region?',
      'Compare employee performance by region',
    ]) {
      const badRes = await agent.post('/api/runs').send({
        scenarioType: 'verified_report',
        selectedGoal: 'auto',
        goalText: q,
      });
      expect(badRes.status).toBe(201);
      expect(badRes.body.run.status).toBe('stopped');
      expect(badRes.body.run.plan.supported).toBe(false);
      expect(badRes.body.run.plan.planType).toBeNull();
      expect(badRes.body.run.finalReport).toBeNull();
      expect(badRes.body.run.handoffs).toHaveLength(0);
    }

    // Zero reputation rewards from unsupported questions
    const wsMid = (await agent.get('/api/workspace')).body as WorkspaceState;
    expect(wsMid.agents.find((a) => a.handle === 'analyst-nova')!.reputation).toBe(novaRepBefore);

    // Imperative "Return net sales by region" must resolve to regional_net_revenue (NOT refund_impact_by_region)
    const revRes = await agent.post('/api/runs').send({
      scenarioType: 'verified_report',
      selectedGoal: 'auto',
      goalText: 'Return net sales by region',
    });
    expect(revRes.status).toBe(201);
    expect(revRes.body.run.status).toBe('verified');
    expect(revRes.body.run.plan.planType).toBe('regional_net_revenue');
    expect(revRes.body.run.finalReport.planType).toBe('regional_net_revenue');
    expect(revRes.body.run.finalReport.netRevenueCents).toBe(10500);
  });
});
