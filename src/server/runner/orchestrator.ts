import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  DEFAULT_SYNTHETIC_LEDGER,
  buildLedgerWithQuantityOverride,
  formatCents,
  type RawLedgerRow,
} from '../../shared/ledgerFixture.js';
import { POLICY } from '../../shared/policy.js';
import type {
  AgentAvailability,
  AuditorComparison,
  DiscoveryDecision,
  EvidenceEvent,
  GoalSelectionMode,
  HandoffRecord,
  NextHireReplay,
  ReportPlan,
  RunStatus,
  RunSummary,
  SalesReportArtifact,
  ScenarioResultCard,
  ScenarioType,
} from '../../shared/types.js';
import { query, withTransaction } from '../db/pool.js';
import {
  sha256CanonicalJson,
  signHandoffEnvelope,
  verifyHandoffEnvelope,
  type HandoffEnvelopeFields,
} from '../identity/crypto.js';
import { listAgentRows, type AgentDbRow } from '../registry/seed.js';
import {
  computeNextHireReplay,
  evaluateDiscovery,
  type DiscoverableAgent,
} from '../discovery/engine.js';
import { runAnalystAgent, runStewardAgent } from '../agents/runtime.js';
import { verifyReportViaIndependentSql } from '../verifier/auditorSql.js';
import {
  applyReputationForAssignmentTx,
  createCompletionReceiptTx,
  hasPriorIdenticalReceiptTx,
  submitReviewTx,
} from '../reputation/ledger.js';
import { appendEvent, publishEventToSubscribers } from '../events/bus.js';
import {
  evaluateBadWorkResult,
  evaluateFakeReviewsResult,
  evaluateImpersonationResult,
  type BadWorkCycleEvidence,
  type ReviewAttemptRecord,
} from './scenarioEvaluator.js';

interface ActiveRunControl {
  sandboxId: string;
  controller: AbortController;
  resumeResolver: (() => void) | null;
  donePromise: Promise<void>;
}

const activeRuns = new Map<string, ActiveRunControl>();

function toDiscoverable(
  row: AgentDbRow,
  availabilityOverrides?: Record<string, AgentAvailability>
): DiscoverableAgent {
  const overrideAvail = availabilityOverrides?.[row.handle];
  return {
    id: row.id,
    sandboxId: row.sandbox_id,
    handle: row.handle,
    displayName: row.display_name,
    ownerAlias: row.owner_alias,
    isAttacker: row.is_attacker,
    capabilities: row.capabilities,
    permittedActions: row.permitted_actions,
    availability: overrideAvail ?? row.availability,
    isFrozen: row.is_frozen,
    reputation: row.reputation,
    completedJobs: row.completed_jobs,
  };
}

class RunCancelledError extends Error {
  constructor(message = 'Run cancelled by human control') {
    super(message);
    this.name = 'RunCancelledError';
  }
}

async function emitPostCommit(sandboxId: string, events: EvidenceEvent[]): Promise<void> {
  for (const ev of events) {
    publishEventToSubscribers(sandboxId, ev);
  }
}

/**
 * Atomic commit guard: rechecks run status, cancel_requested, active_work_token,
 * and optional agent freeze state inside the database transaction right before committing.
 */
async function assertCommitAllowedTx(
  client: PoolClient,
  params: {
    runId: string;
    workToken: string;
    agentIdsToCheck?: string[];
  }
): Promise<void> {
  const runRes = await client.query<{
    status: RunStatus;
    cancel_requested: boolean;
    active_work_token: string;
  }>(
    'SELECT status, cancel_requested, active_work_token FROM runs WHERE id = $1 FOR UPDATE',
    [params.runId]
  );
  const run = runRes.rows[0];
  if (
    !run ||
    run.cancel_requested ||
    run.active_work_token !== params.workToken ||
    (run.status !== 'running' && run.status !== 'paused')
  ) {
    throw new RunCancelledError('Stale work token or cancelled run blocked commit.');
  }

  if (params.agentIdsToCheck && params.agentIdsToCheck.length > 0) {
    const agentRes = await client.query<{ handle: string; is_frozen: boolean }>(
      'SELECT handle, is_frozen FROM agents WHERE id = ANY($1::uuid[]) FOR UPDATE',
      [params.agentIdsToCheck]
    );
    const frozen = agentRes.rows.find((a) => a.is_frozen);
    if (frozen) {
      throw new RunCancelledError(`Agent ${frozen.handle} was frozen before commit.`);
    }
  }
}

async function waitForStepCheckpoint(
  sandboxId: string,
  runId: string,
  workToken: string,
  stageLabel: string,
  control: ActiveRunControl
): Promise<void> {
  if (control.controller.signal.aborted) {
    throw new RunCancelledError();
  }

  const emitted: EvidenceEvent[] = [];
  await withTransaction(async (client) => {
    await assertCommitAllowedTx(client, { runId, workToken });
    await client.query(
      `UPDATE runs SET status = 'paused', paused_at_stage = $1, updated_at = NOW() WHERE id = $2`,
      [stageLabel, runId]
    );
    emitted.push(
      await appendEvent(
        {
          sandboxId,
          runId,
          eventType: 'checkpoint_paused',
          summary: `Paused at checkpoint "${stageLabel}". Click "Continue next step" to proceed, or test "Stop run" / "Freeze".`,
          payload: { stage: stageLabel },
        },
        client
      )
    );
  });
  await emitPostCommit(sandboxId, emitted);

  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      control.resumeResolver = null;
      reject(new RunCancelledError('Cancelled while paused at step checkpoint.'));
    };

    if (control.controller.signal.aborted) {
      onAbort();
      return;
    }

    control.controller.signal.addEventListener('abort', onAbort, { once: true });
    control.resumeResolver = () => {
      control.controller.signal.removeEventListener('abort', onAbort);
      control.resumeResolver = null;
      resolve();
    };
  });

  const resumeEmitted: EvidenceEvent[] = [];
  await withTransaction(async (client) => {
    await assertCommitAllowedTx(client, { runId, workToken });
    await client.query(
      `UPDATE runs SET status = 'running', paused_at_stage = NULL, updated_at = NOW() WHERE id = $1`,
      [runId]
    );
    resumeEmitted.push(
      await appendEvent(
        {
          sandboxId,
          runId,
          eventType: 'checkpoint_resumed',
          summary: `Resumed past checkpoint "${stageLabel}".`,
          payload: { stage: stageLabel },
        },
        client
      )
    );
  });
  await emitPostCommit(sandboxId, resumeEmitted);
}

/**
 * Shared cryptographic handoff verifier + transactional persistence used by ALL scenarios.
 * Enforces Ed25519 signature, payload SHA-256 digest, scope, permissions, freshness, assignment,
 * and database-enforced nonce uniqueness.
 */
async function submitAndVerifyHandoffTx(
  client: PoolClient,
  params: {
    sandboxId: string;
    runId: string;
    workToken: string;
    assignmentId: string | null;
    stage: string;
    actualSigner: AgentDbRow;
    claimedSender: AgentDbRow;
    recipient: AgentDbRow;
    action: string;
    artifactKind: string;
    artifactContent: unknown;
    inputSummary: string;
    outputSummary: string;
    expectedAssignedSenderId?: string | null;
    overrideNonce?: string;
    overrideTimestampIso?: string;
  }
): Promise<{
  handoffId: string;
  artifactId: string;
  verified: boolean;
  code: string;
  reason: string;
  event: EvidenceEvent;
}> {
  await assertCommitAllowedTx(client, {
    runId: params.runId,
    workToken: params.workToken,
  });

  const artifactId = crypto.randomUUID();
  const artifactDigest = sha256CanonicalJson(params.artifactContent);

  await client.query(
    `
    INSERT INTO artifacts (id, run_id, sandbox_id, assignment_id, kind, content_json, digest_sha256)
    VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
    `,
    [
      artifactId,
      params.runId,
      params.sandboxId,
      params.assignmentId,
      params.artifactKind,
      JSON.stringify(params.artifactContent),
      artifactDigest,
    ]
  );

  const nonce = params.overrideNonce ?? crypto.randomBytes(16).toString('hex');
  const timestampIso = params.overrideTimestampIso ?? new Date().toISOString();

  const envelope: HandoffEnvelopeFields = {
    senderId: params.claimedSender.id,
    recipientId: params.recipient.id,
    sandboxId: params.sandboxId,
    runId: params.runId,
    action: params.action,
    artifactDigest,
    timestampIso,
    nonce,
  };

  // Sign with actualSigner's private key (matches claimedSender in honest runs; differs in impersonation!)
  const signatureB64 = signHandoffEnvelope(envelope, params.actualSigner.encrypted_private_key);

  // Check nonce uniqueness transactionally BEFORE accepting
  const nonceExists = await client.query<{ id: string }>(
    'SELECT id FROM handoffs WHERE nonce = $1',
    [nonce]
  );

  let valid: boolean;
  let code: string;
  let reason: string;

  if (nonceExists.rows.length > 0) {
    valid = false;
    code = 'nonce_replay';
    reason = `Rejected duplicate nonce "${nonce.slice(0, 12)}...": replay attack blocked.`;
  } else {
    const check = verifyHandoffEnvelope({
      envelope,
      signatureB64,
      actualArtifactContent: params.artifactContent,
      expectedSandboxId: params.sandboxId,
      expectedRunId: params.runId,
      expectedRecipientId: params.recipient.id,
      expectedAssignedSenderId: params.expectedAssignedSenderId,
      claimedSenderRecord: {
        id: params.claimedSender.id,
        sandboxId: params.claimedSender.sandbox_id,
        handle: params.claimedSender.handle,
        publicKeyPem: params.claimedSender.public_key_pem,
        permittedActions: params.claimedSender.permitted_actions,
        isFrozen: params.claimedSender.is_frozen,
      },
    });
    valid = check.valid;
    code = check.code;
    reason = check.reason;
  }

  const handoffId = crypto.randomUUID();
  const storedNonce = nonceExists.rows.length > 0 ? `${nonce}:rejected:${handoffId.slice(0, 8)}` : nonce;

  await client.query(
    `
    INSERT INTO handoffs (
      id, run_id, sandbox_id, assignment_id, stage,
      sender_agent_id, claimed_sender_id, recipient_agent_id,
      action, artifact_id, artifact_kind, artifact_digest,
      timestamp_iso, nonce, signature_b64, verified, verifier_reason,
      input_summary, output_summary
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)
    `,
    [
      handoffId,
      params.runId,
      params.sandboxId,
      params.assignmentId,
      params.stage,
      params.actualSigner.id,
      params.claimedSender.id,
      params.recipient.id,
      params.action,
      artifactId,
      params.artifactKind,
      artifactDigest,
      timestampIso,
      storedNonce,
      signatureB64,
      valid,
      reason,
      params.inputSummary,
      params.outputSummary,
    ]
  );

  const event = await appendEvent(
    {
      sandboxId: params.sandboxId,
      runId: params.runId,
      eventType: valid ? 'handoff_verified' : 'handoff_rejected',
      actorAgentId: valid ? params.claimedSender.id : null,
      actorHandle: valid ? params.claimedSender.handle : params.claimedSender.handle,
      summary: valid
        ? `Signed handoff verified (${params.stage}): ${params.claimedSender.handle} → ${params.recipient.handle} [${params.action}]`
        : `Signed handoff REJECTED (${params.stage}): claimed ${params.claimedSender.handle} → ${params.recipient.handle} — ${reason}`,
      payload: {
        handoffId,
        stage: params.stage,
        claimedSender: params.claimedSender.handle,
        recipient: params.recipient.handle,
        action: params.action,
        artifactDigest: artifactDigest.slice(0, 16),
        code,
        verified: valid,
        verifierReason: reason,
      },
    },
    client
  );

  return { handoffId, artifactId, verified: valid, code, reason, event };
}

interface PipelineCycleResult {
  outcome: 'verified' | 'rejected' | 'no_candidates' | 'unsupported_goal';
  steward: AgentDbRow;
  analyst: AgentDbRow | null;
  auditor: AgentDbRow | null;
  analystAssignmentId: string | null;
  analystDiscovery: DiscoveryDecision;
  auditorDiscovery: DiscoveryDecision | null;
  analystHandoffVerified: boolean;
  plan: ReportPlan | null;
  report: SalesReportArtifact | null;
  comparison: AuditorComparison | null;
  reportWithheld: boolean;
  reputationApplied: boolean;
  receiptId: string | null;
  analystRepBefore: number | null;
  analystRepAfter: number | null;
  auditorRepBefore: number | null;
  auditorRepAfter: number | null;
  evidenceEventId: number | null;
  reason: string;
}

function toBadWorkEvidence(cycle: PipelineCycleResult): BadWorkCycleEvidence {
  return {
    outcome: cycle.outcome === 'unsupported_goal' ? 'no_candidates' : cycle.outcome,
    analyst: cycle.analyst
      ? {
          id: cycle.analyst.id,
          handle: cycle.analyst.handle,
          displayName: cycle.analyst.display_name,
        }
      : null,
    auditor: cycle.auditor
      ? {
          id: cycle.auditor.id,
          handle: cycle.auditor.handle,
          displayName: cycle.auditor.display_name,
        }
      : null,
    handoffVerified: cycle.analystHandoffVerified,
    report: cycle.report,
    comparison: cycle.comparison,
    reportWithheld: cycle.reportWithheld,
    repBefore: cycle.analystRepBefore,
    repAfter: cycle.analystRepAfter,
    reputationApplied: cycle.reputationApplied,
    evidenceEventId: cycle.evidenceEventId,
    reason: cycle.reason,
  };
}

/**
 * Core three-agent pipeline:
 * Steward validates raw ledger -> discovers Analyst -> signs handoff ->
 * Analyst aggregates in TypeScript -> discovers independent Auditor -> signs handoff ->
 * Auditor verifies signature & recomputes via PostgreSQL SQL -> publishes or rejects with transactional trust delta.
 */
async function executeThreeAgentCycle(params: {
  sandboxId: string;
  runId: string;
  workToken: string;
  control: ActiveRunControl;
  rawRows: RawLedgerRow[];
  inputDigest: string;
  goalText: string;
  preferredPlan?: GoalSelectionMode;
  stepMode: boolean;
  stagePrefix: string;
  stepOffset: number;
  excludeAnalystIds?: string[];
  availabilityOverrides?: Record<string, AgentAvailability>;
}): Promise<PipelineCycleResult> {
  const { sandboxId, runId, workToken, control } = params;

  // Step 1: Load agents and locate Steward
  const initialAgents = await listAgentRows(sandboxId);
  const steward = initialAgents.find((a) => a.role_type === 'steward');
  if (!steward || steward.is_frozen) {
    const reason = steward
      ? `Steward ${steward.handle} is frozen by human control; cannot start report pipeline.`
      : 'No steward agent registered in sandbox.';
    const ev = await appendEvent({
      sandboxId,
      runId,
      eventType: 'pipeline_blocked',
      summary: reason,
      payload: { stage: `${params.stagePrefix}steward` },
    });
    return {
      outcome: 'no_candidates',
      steward: steward ?? initialAgents[0]!,
      analyst: null,
      auditor: null,
      analystAssignmentId: null,
      analystDiscovery: {
        stage: `${params.stagePrefix}analyst`,
        requiredCapabilities: ['sales.aggregate', 'report.draft'],
        requiredAction: 'compute_report',
        formula: POLICY.DISCOVERY_FORMULA_TEXT,
        selectedAgentId: null,
        selectedHandle: null,
        reason,
        candidates: [],
      },
      auditorDiscovery: null,
      analystHandoffVerified: false,
      plan: null,
      report: null,
      comparison: null,
      reportWithheld: true,
      reputationApplied: false,
      receiptId: null,
      analystRepBefore: null,
      analystRepAfter: null,
      auditorRepBefore: null,
      auditorRepAfter: null,
      evidenceEventId: ev.id,
      reason,
    };
  }

  // Steward runs outside DB tx (allows live Gemini/OpenAI planning + cooperative abort)
  const stewardOutput = await runStewardAgent({
    rawRows: params.rawRows,
    goalText: params.goalText,
    requestedGoalSelection: params.preferredPlan ?? 'auto',
    signal: control.controller.signal,
  });

  // P1.2: Handle unsupported business questions honestly instead of silently running an unrelated default report
  if (!stewardOutput.plan.supported || !stewardOutput.plan.planType) {
    const unsupportedEvents: EvidenceEvent[] = [];
    const unsupportedReason =
      stewardOutput.plan.unsupportedReason ??
      'Unsupported business question: TrustMesh supports regional net revenue or regional refund impact.';
    await withTransaction(async (client) => {
      await assertCommitAllowedTx(client, {
        runId,
        workToken,
        agentIdsToCheck: [steward.id],
      });
      await client.query(
        `
        UPDATE runs
        SET plan_json = $1::jsonb,
            updated_at = NOW()
        WHERE id = $2
        `,
        [JSON.stringify(stewardOutput.plan), runId]
      );
      unsupportedEvents.push(
        await appendEvent(
          {
            sandboxId,
            runId,
            eventType: 'plan_unsupported',
            actorAgentId: steward.id,
            actorHandle: steward.handle,
            summary: `${steward.display_name} halted: ${unsupportedReason}`,
            payload: {
              goalText: params.goalText,
              interpretedGoal: stewardOutput.plan.interpretedGoal,
              mode: stewardOutput.plan.mode,
              provider: stewardOutput.plan.provider,
              unsupportedReason,
            },
          },
          client
        )
      );
    });
    await emitPostCommit(sandboxId, unsupportedEvents);

    return {
      outcome: 'unsupported_goal',
      steward,
      analyst: null,
      auditor: null,
      analystAssignmentId: null,
      analystDiscovery: {
        stage: `${params.stagePrefix}analyst`,
        requiredCapabilities: ['sales.aggregate', 'report.draft'],
        requiredAction: 'compute_report',
        formula: POLICY.DISCOVERY_FORMULA_TEXT,
        selectedAgentId: null,
        selectedHandle: null,
        reason: unsupportedReason,
        candidates: [],
      },
      auditorDiscovery: null,
      analystHandoffVerified: false,
      plan: stewardOutput.plan,
      report: null,
      comparison: null,
      reportWithheld: true,
      reputationApplied: false,
      receiptId: null,
      analystRepBefore: null,
      analystRepAfter: null,
      auditorRepBefore: null,
      auditorRepAfter: null,
      evidenceEventId: unsupportedEvents[0]?.id ?? null,
      reason: unsupportedReason,
    };
  }

  const resolvedPlanType = stewardOutput.plan.planType;
  // P1.2: Compute reputation input fingerprint strictly from the ACTUAL resolved computation plan
  const resolvedInputDigest = sha256CanonicalJson({
    rows: params.rawRows,
    resolvedPlanType,
  });

  // Discover Analyst dynamically from current registry (applying scenario-scoped overrides in memory only)
  const agentsForAnalyst = await listAgentRows(sandboxId);
  const analystDiscovery = evaluateDiscovery(
    agentsForAnalyst.map((a) => toDiscoverable(a, params.availabilityOverrides)),
    {
      sandboxId,
      stage: `${params.stagePrefix}analyst`,
      requiredCapabilities: ['sales.aggregate', 'report.draft'],
      requiredAction: 'compute_report',
      excludeAgentIds: [steward.id, ...(params.excludeAnalystIds ?? [])],
    }
  );

  const stewardAssignmentId = crypto.randomUUID();
  const analystAssignmentId = analystDiscovery.selectedAgentId ? crypto.randomUUID() : null;
  const selectedAnalyst = analystDiscovery.selectedAgentId
    ? agentsForAnalyst.find((a) => a.id === analystDiscovery.selectedAgentId) ?? null
    : null;

  const postStewardEvents: EvidenceEvent[] = [];
  await withTransaction(async (client) => {
    await assertCommitAllowedTx(client, {
      runId,
      workToken,
      agentIdsToCheck: [steward.id],
    });

    await client.query(
      `
      UPDATE runs
      SET plan_json = $1::jsonb,
          cleaned_ledger_json = $2::jsonb,
          input_digest = $3,
          updated_at = NOW()
      WHERE id = $4
      `,
      [
        JSON.stringify(stewardOutput.plan),
        JSON.stringify({
          validRows: stewardOutput.validRows,
          excludedRows: stewardOutput.excludedRows,
        }),
        resolvedInputDigest,
        runId,
      ]
    );

    await client.query(
      `
      INSERT INTO assignments (id, run_id, sandbox_id, step_index, stage, agent_id, work_token, status, verdict, verdict_reason)
      VALUES ($1, $2, $3, $4, $5, $6, $7, 'completed', 'verified', $8)
      `,
      [
        stewardAssignmentId,
        runId,
        sandboxId,
        params.stepOffset + 1,
        `${params.stagePrefix}steward`,
        steward.id,
        workToken,
        `Validated ${stewardOutput.validRows.length} valid row(s), excluded ${stewardOutput.excludedRows.length} row(s).`,
      ]
    );

    postStewardEvents.push(
      await appendEvent(
        {
          sandboxId,
          runId,
          eventType: 'steward_validated',
          actorAgentId: steward.id,
          actorHandle: steward.handle,
          summary: `${steward.display_name} validated raw ledger: ${stewardOutput.validRows.length} valid, ${stewardOutput.excludedRows.length} excluded. Plan: ${stewardOutput.plan.planType} (${stewardOutput.plan.mode}).`,
          payload: {
            validCount: stewardOutput.validRows.length,
            excludedCount: stewardOutput.excludedRows.length,
            excludedReasons: stewardOutput.excludedRows.map((r) => `${r.orderId}: ${r.reasonCode}`),
            planMode: stewardOutput.plan.mode,
            planType: stewardOutput.plan.planType,
          },
        },
        client
      )
    );

    await client.query(
      `
      INSERT INTO assignments (id, run_id, sandbox_id, step_index, stage, agent_id, work_token, status, discovery_snapshot_json)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
      `,
      [
        analystAssignmentId ?? crypto.randomUUID(),
        runId,
        sandboxId,
        params.stepOffset + 2,
        `${params.stagePrefix}analyst`,
        selectedAnalyst?.id ?? null,
        workToken,
        selectedAnalyst ? 'active' : 'cancelled',
        JSON.stringify(analystDiscovery),
      ]
    );

    postStewardEvents.push(
      await appendEvent(
        {
          sandboxId,
          runId,
          eventType: 'discovery_completed',
          actorAgentId: steward.id,
          actorHandle: steward.handle,
          summary: analystDiscovery.reason,
          payload: {
            stage: analystDiscovery.stage,
            selectedHandle: analystDiscovery.selectedHandle,
            formula: analystDiscovery.formula,
          },
        },
        client
      )
    );

    if (selectedAnalyst && analystAssignmentId) {
      const cleanedArtifact = {
        plan: stewardOutput.plan,
        validRows: stewardOutput.validRows,
        excludedRows: stewardOutput.excludedRows,
      };
      const handoff = await submitAndVerifyHandoffTx(client, {
        sandboxId,
        runId,
        workToken,
        assignmentId: stewardAssignmentId,
        stage: `${params.stagePrefix}steward_to_analyst`,
        actualSigner: steward,
        claimedSender: steward,
        recipient: selectedAnalyst,
        action: 'dispatch_handoff',
        artifactKind: 'cleaned_ledger',
        artifactContent: cleanedArtifact,
        inputSummary: `${params.rawRows.length} raw ledger rows`,
        outputSummary: `${stewardOutput.validRows.length} valid rows, ${stewardOutput.excludedRows.length} excluded`,
        expectedAssignedSenderId: steward.id,
      });
      postStewardEvents.push(handoff.event);
      if (!handoff.verified) {
        throw new Error(`Steward handoff unexpectedly failed: ${handoff.reason}`);
      }
    }
  });
  await emitPostCommit(sandboxId, postStewardEvents);

  if (!selectedAnalyst || !analystAssignmentId) {
    return {
      outcome: 'no_candidates',
      steward,
      analyst: null,
      auditor: null,
      analystAssignmentId: null,
      analystDiscovery,
      auditorDiscovery: null,
      analystHandoffVerified: false,
      plan: null,
      report: null,
      comparison: null,
      reportWithheld: true,
      reputationApplied: false,
      receiptId: null,
      analystRepBefore: null,
      analystRepAfter: null,
      auditorRepBefore: null,
      auditorRepAfter: null,
      evidenceEventId: postStewardEvents[postStewardEvents.length - 1]?.id ?? null,
      reason: analystDiscovery.reason,
    };
  }

  // Optional step-through pause BEFORE analyst executes
  if (params.stepMode) {
    await waitForStepCheckpoint(
      sandboxId,
      runId,
      workToken,
      `${params.stagePrefix}before_analyst`,
      control
    );
  }

  // Step 2: Analyst computes report in TypeScript (and optionally drafts LLM commentary)
  const report = await runAnalystAgent({
    agentHandle: selectedAnalyst.handle,
    planType: resolvedPlanType,
    validRows: stewardOutput.validRows,
    excludedRows: stewardOutput.excludedRows,
    signal: control.controller.signal,
  });

  // Discover independent Auditor dynamically from current registry
  const agentsForAuditor = await listAgentRows(sandboxId);
  const auditorDiscovery = evaluateDiscovery(
    agentsForAuditor.map((a) => toDiscoverable(a, params.availabilityOverrides)),
    {
      sandboxId,
      stage: `${params.stagePrefix}auditor`,
      requiredCapabilities: ['sales.verify', 'report.publish'],
      requiredAction: 'verify_report',
      excludeAgentIds: [steward.id, selectedAnalyst.id],
      requireIndependentFromOwners: [selectedAnalyst.owner_alias],
    }
  );

  const selectedAuditor = auditorDiscovery.selectedAgentId
    ? agentsForAuditor.find((a) => a.id === auditorDiscovery.selectedAgentId) ?? null
    : null;
  const auditorAssignmentId = selectedAuditor ? crypto.randomUUID() : null;

  let analystHandoffVerified = false;
  const postAnalystEvents: EvidenceEvent[] = [];
  await withTransaction(async (client) => {
    await assertCommitAllowedTx(client, {
      runId,
      workToken,
      agentIdsToCheck: [selectedAnalyst.id],
    });

    await client.query(
      `
      INSERT INTO assignments (id, run_id, sandbox_id, step_index, stage, agent_id, work_token, status, discovery_snapshot_json)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
      `,
      [
        auditorAssignmentId ?? crypto.randomUUID(),
        runId,
        sandboxId,
        params.stepOffset + 3,
        `${params.stagePrefix}auditor`,
        selectedAuditor?.id ?? null,
        workToken,
        selectedAuditor ? 'active' : 'cancelled',
        JSON.stringify(auditorDiscovery),
      ]
    );

    postAnalystEvents.push(
      await appendEvent(
        {
          sandboxId,
          runId,
          eventType: 'discovery_completed',
          actorAgentId: selectedAnalyst.id,
          actorHandle: selectedAnalyst.handle,
          summary: auditorDiscovery.reason,
          payload: {
            stage: auditorDiscovery.stage,
            selectedHandle: auditorDiscovery.selectedHandle,
            formula: auditorDiscovery.formula,
          },
        },
        client
      )
    );

    if (selectedAuditor && auditorAssignmentId) {
      const handoff = await submitAndVerifyHandoffTx(client, {
        sandboxId,
        runId,
        workToken,
        assignmentId: analystAssignmentId,
        stage: `${params.stagePrefix}analyst_to_auditor`,
        actualSigner: selectedAnalyst,
        claimedSender: selectedAnalyst,
        recipient: selectedAuditor,
        action: 'dispatch_handoff',
        artifactKind: 'draft_report',
        artifactContent: report,
        inputSummary: `${stewardOutput.validRows.length} cleaned ledger rows`,
        outputSummary: `Claimed net revenue ${formatCents(report.netRevenueCents)}, top region ${report.topRegion}`,
        expectedAssignedSenderId: selectedAnalyst.id,
      });
      postAnalystEvents.push(handoff.event);
      analystHandoffVerified = handoff.verified;
      if (!handoff.verified) {
        throw new Error(`Analyst handoff failed verification: ${handoff.reason}`);
      }
    }
  });
  await emitPostCommit(sandboxId, postAnalystEvents);

  if (!selectedAuditor || !auditorAssignmentId) {
    return {
      outcome: 'no_candidates',
      steward,
      analyst: selectedAnalyst,
      auditor: null,
      analystAssignmentId,
      analystDiscovery,
      auditorDiscovery,
      analystHandoffVerified: false,
      plan: stewardOutput.plan,
      report,
      comparison: null,
      reportWithheld: true,
      reputationApplied: false,
      receiptId: null,
      analystRepBefore: selectedAnalyst.reputation,
      analystRepAfter: selectedAnalyst.reputation,
      auditorRepBefore: null,
      auditorRepAfter: null,
      evidenceEventId: postAnalystEvents[postAnalystEvents.length - 1]?.id ?? null,
      reason: auditorDiscovery.reason,
    };
  }

  // Optional step-through pause BEFORE auditor verifies & commits verdict
  if (params.stepMode) {
    await waitForStepCheckpoint(
      sandboxId,
      runId,
      workToken,
      `${params.stagePrefix}before_auditor`,
      control
    );
  }

  // Step 3: Auditor independently verifies via PostgreSQL SQL and commits verdict + reputation atomically
  let comparison!: AuditorComparison;
  let receiptId: string | null = null;
  let analystRepBefore = selectedAnalyst.reputation;
  let analystRepAfter = selectedAnalyst.reputation;
  let auditorRepBefore = selectedAuditor.reputation;
  let auditorRepAfter = selectedAuditor.reputation;
  let reputationApplied = false;
  let reportWithheld = true;
  const verdictEvents: EvidenceEvent[] = [];

  await withTransaction(async (client) => {
    await assertCommitAllowedTx(client, {
      runId,
      workToken,
      agentIdsToCheck: [selectedAnalyst.id, selectedAuditor.id],
    });

    comparison = await verifyReportViaIndependentSql(
      client,
      runId,
      resolvedPlanType,
      report
    );

    if (comparison.passed) {
      const verdictEvent = await appendEvent(
        {
          sandboxId,
          runId,
          eventType: 'audit_verified',
          actorAgentId: selectedAuditor.id,
          actorHandle: selectedAuditor.handle,
          summary: `${selectedAuditor.display_name} independently verified report via SQL: net revenue ${formatCents(comparison.expectedNetRevenueCents)}, top region ${comparison.expectedTopRegion}. Report published.`,
          payload: {
            method: comparison.method,
            observedNetRevenueCents: comparison.observedNetRevenueCents,
            expectedNetRevenueCents: comparison.expectedNetRevenueCents,
            topRegion: comparison.expectedTopRegion,
            analyst: selectedAnalyst.handle,
          },
        },
        client
      );
      verdictEvents.push(verdictEvent);

      // Check repeated identical job anti-farming rule between same parties (using resolved plan digest!)
      const alreadyRewarded = await hasPriorIdenticalReceiptTx(
        client,
        sandboxId,
        selectedAnalyst.id,
        selectedAuditor.id,
        resolvedInputDigest
      );

      receiptId = await createCompletionReceiptTx(client, {
        sandboxId,
        runId,
        assignmentId: analystAssignmentId,
        agentId: selectedAnalyst.id,
        counterpartyAgentId: selectedAuditor.id,
        inputDigest: resolvedInputDigest,
      });

      const analystDelta = alreadyRewarded ? 0 : POLICY.VERIFIED_COMPLETION_DELTA;
      const analystReason = alreadyRewarded
        ? `Verified completion on repeated identical input with ${selectedAuditor.handle} (+0 anti-farming cap).`
        : `Independently verified sales report by ${selectedAuditor.handle} (+${POLICY.VERIFIED_COMPLETION_DELTA}).`;

      const analystRep = await applyReputationForAssignmentTx(client, {
        sandboxId,
        agentId: selectedAnalyst.id,
        runId,
        assignmentId: analystAssignmentId,
        delta: analystDelta,
        reason: analystReason,
        evidenceEventId: verdictEvent.id,
        incrementCompletedJobs: true,
      });
      analystRepBefore = analystRep.scoreBefore;
      analystRepAfter = analystRep.scoreAfter;
      reputationApplied = analystRep.applied;
      reportWithheld = false;

      const auditorDelta = alreadyRewarded ? 0 : POLICY.VERIFIED_COMPLETION_DELTA;
      const auditorReason = alreadyRewarded
        ? `Independent SQL audit on repeated identical input (+0 anti-farming cap).`
        : `Completed independent SQL audit for ${selectedAnalyst.handle} (+${POLICY.VERIFIED_COMPLETION_DELTA}).`;

      const auditorRep = await applyReputationForAssignmentTx(client, {
        sandboxId,
        agentId: selectedAuditor.id,
        runId,
        assignmentId: auditorAssignmentId,
        delta: auditorDelta,
        reason: auditorReason,
        evidenceEventId: verdictEvent.id,
        incrementCompletedJobs: true,
      });
      auditorRepBefore = auditorRep.scoreBefore;
      auditorRepAfter = auditorRep.scoreAfter;

      await client.query(
        `UPDATE assignments SET status = 'completed', verdict = 'verified', verdict_reason = $1, updated_at = NOW() WHERE id = $2`,
        ['Independent SQL audit matched all totals and row membership.', analystAssignmentId]
      );
      await client.query(
        `UPDATE assignments SET status = 'completed', verdict = 'verified', verdict_reason = $1, updated_at = NOW() WHERE id = $2`,
        ['Verified and published sales report.', auditorAssignmentId]
      );

      await client.query(
        `
        INSERT INTO artifacts (id, run_id, sandbox_id, assignment_id, kind, content_json, digest_sha256)
        VALUES ($1, $2, $3, $4, 'verified_report', $5::jsonb, $6)
        `,
        [
          crypto.randomUUID(),
          runId,
          sandboxId,
          auditorAssignmentId,
          JSON.stringify(report),
          sha256CanonicalJson(report),
        ]
      );

      await client.query(
        `
        UPDATE runs
        SET final_report_json = $1::jsonb,
            auditor_comparison_json = $2::jsonb,
            updated_at = NOW()
        WHERE id = $3
        `,
        [JSON.stringify(report), JSON.stringify(comparison), runId]
      );

      verdictEvents.push(
        await appendEvent(
          {
            sandboxId,
            runId,
            eventType: 'reputation_updated',
            actorAgentId: selectedAnalyst.id,
            actorHandle: selectedAnalyst.handle,
            summary: `${selectedAnalyst.display_name} reputation ${analystRepBefore} → ${analystRepAfter} (${analystRep.actualDelta >= 0 ? '+' : ''}${analystRep.actualDelta}); ${selectedAuditor.display_name} ${auditorRepBefore} → ${auditorRepAfter} (${auditorRep.actualDelta >= 0 ? '+' : ''}${auditorRep.actualDelta}).`,
            payload: {
              analystHandle: selectedAnalyst.handle,
              analystDelta: analystRep.actualDelta,
              auditorHandle: selectedAuditor.handle,
              auditorDelta: auditorRep.actualDelta,
              antiFarmingApplied: alreadyRewarded,
            },
          },
          client
        )
      );
    } else {
      const rejectEvent = await appendEvent(
        {
          sandboxId,
          runId,
          eventType: 'audit_rejected',
          actorAgentId: selectedAuditor.id,
          actorHandle: selectedAuditor.handle,
          summary: `${selectedAuditor.display_name} REJECTED signed report from ${selectedAnalyst.display_name}: observed ${formatCents(comparison.observedNetRevenueCents)} vs SQL expected ${formatCents(comparison.expectedNetRevenueCents)}. Report withheld.`,
          payload: {
            method: comparison.method,
            observedNetRevenueCents: comparison.observedNetRevenueCents,
            expectedNetRevenueCents: comparison.expectedNetRevenueCents,
            mismatches: comparison.mismatches,
            responsibleAnalyst: selectedAnalyst.handle,
          },
        },
        client
      );
      verdictEvents.push(rejectEvent);

      const penaltyRes = await applyReputationForAssignmentTx(client, {
        sandboxId,
        agentId: selectedAnalyst.id,
        runId,
        assignmentId: analystAssignmentId,
        delta: POLICY.REJECTED_WORK_DELTA,
        reason: `Attributable signed bad work rejected by ${selectedAuditor.handle}: ${comparison.mismatches[0] ?? 'numeric mismatch'}.`,
        evidenceEventId: rejectEvent.id,
        incrementCompletedJobs: false,
      });
      analystRepBefore = penaltyRes.scoreBefore;
      analystRepAfter = penaltyRes.scoreAfter;
      reputationApplied = penaltyRes.applied;
      reportWithheld = true;

      await client.query(
        `UPDATE assignments SET status = 'rejected', verdict = 'rejected', verdict_reason = $1, updated_at = NOW() WHERE id = $2`,
        [comparison.mismatches.join(' '), analystAssignmentId]
      );
      await client.query(
        `UPDATE assignments SET status = 'completed', verdict = 'verified', verdict_reason = $1, updated_at = NOW() WHERE id = $2`,
        ['Caught mismatch and withheld unverified report.', auditorAssignmentId]
      );
      await client.query(
        `UPDATE runs SET auditor_comparison_json = $1::jsonb, updated_at = NOW() WHERE id = $2`,
        [JSON.stringify(comparison), runId]
      );

      verdictEvents.push(
        await appendEvent(
          {
            sandboxId,
            runId,
            eventType: 'reputation_updated',
            actorAgentId: selectedAnalyst.id,
            actorHandle: selectedAnalyst.handle,
            summary: `${selectedAnalyst.display_name} penalized ${analystRepBefore} → ${analystRepAfter} (${penaltyRes.actualDelta}) for attributable signed mismatch.`,
            payload: {
              agentHandle: selectedAnalyst.handle,
              scoreBefore: analystRepBefore,
              scoreAfter: analystRepAfter,
              delta: penaltyRes.actualDelta,
            },
          },
          client
        )
      );
    }
  });
  await emitPostCommit(sandboxId, verdictEvents);

  return {
    outcome: comparison.passed ? 'verified' : 'rejected',
    steward,
    analyst: selectedAnalyst,
    auditor: selectedAuditor,
    analystAssignmentId,
    analystDiscovery,
    auditorDiscovery,
    analystHandoffVerified,
    plan: stewardOutput.plan,
    report,
    comparison,
    reportWithheld,
    reputationApplied,
    receiptId,
    analystRepBefore,
    analystRepAfter,
    auditorRepBefore,
    auditorRepAfter,
    evidenceEventId: verdictEvents[0]?.id ?? null,
    reason: comparison.passed
      ? 'Independent SQL verification passed.'
      : comparison.mismatches.join(' '),
  };
}

export interface StartScenarioInput {
  sandboxId: string;
  scenarioType: ScenarioType;
  stepMode?: boolean;
  quantityOverride?: number;
  goalText?: string;
  preferredPlan?: GoalSelectionMode;
  customRows?: RawLedgerRow[]; // Used by unit/integration fixtures (e.g. minimal $45/$60 fixture)
}

export async function startScenarioRun(input: StartScenarioInput): Promise<{
  runId: string;
  waitForCompletion: () => Promise<void>;
}> {
  const sbRes = await query<{
    editable_quantity: number;
    selected_goal: GoalSelectionMode;
    goal_text: string;
  }>(
    'SELECT editable_quantity, selected_goal, goal_text FROM sandboxes WHERE id = $1',
    [input.sandboxId]
  );
  const sb = sbRes.rows[0];
  if (!sb) throw new Error('Sandbox not found');

  const quantity = input.quantityOverride ?? sb.editable_quantity;
  // If caller provided a custom goalText without an explicit preferredPlan, interpret from question ('auto')
  const preferredPlan: GoalSelectionMode =
    input.preferredPlan ?? (input.goalText !== undefined ? 'auto' : sb.selected_goal);
  const goalText = (input.goalText ?? sb.goal_text).trim().slice(0, POLICY.MAX_GOAL_LENGTH);
  const rawRows = input.customRows
    ? buildLedgerWithQuantityOverride(input.customRows, input.quantityOverride)
    : buildLedgerWithQuantityOverride(DEFAULT_SYNTHETIC_LEDGER, quantity);
  // Initial digest before Steward resolves plan; updated with resolvedPlanType once Steward completes
  const inputDigest = sha256CanonicalJson({ rows: rawRows, requestedGoal: preferredPlan, goalText });

  const runId = crypto.randomUUID();
  const workToken = crypto.randomUUID();
  const stepMode = Boolean(input.stepMode);

  const startEvents: EvidenceEvent[] = [];
  await withTransaction(async (client) => {
    await client.query(
      `
      INSERT INTO runs (
        id, sandbox_id, scenario_type, status, step_mode, goal_text,
        input_ledger_json, input_digest, active_work_token
      )
      VALUES ($1, $2, $3, 'running', $4, $5, $6::jsonb, $7, $8)
      `,
      [
        runId,
        input.sandboxId,
        input.scenarioType,
        stepMode,
        goalText,
        JSON.stringify(rawRows),
        inputDigest,
        workToken,
      ]
    );

    // Store immutable input ledger rows for independent SQL verification
    for (const row of rawRows) {
      await client.query(
        `
        INSERT INTO run_ledger_rows (
          run_id, sandbox_id, row_index, order_id, region, quantity, unit_price_cents, refund_cents
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        `,
        [
          runId,
          input.sandboxId,
          row.rowIndex,
          row.orderId,
          row.region,
          row.quantity,
          row.unitPriceCents,
          row.refundCents,
        ]
      );
    }

    startEvents.push(
      await appendEvent(
        {
          sandboxId: input.sandboxId,
          runId,
          eventType: 'run_started',
          summary: `Started scenario "${input.scenarioType}" (${stepMode ? 'step-through checkpoints ON' : 'automatic execution'}).`,
          payload: {
            scenarioType: input.scenarioType,
            stepMode,
            inputDigest: inputDigest.slice(0, 16),
            rowCount: rawRows.length,
          },
        },
        client
      )
    );
  });
  await emitPostCommit(input.sandboxId, startEvents);

  const controller = new AbortController();
  let resolveDone!: () => void;
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const control: ActiveRunControl = {
    sandboxId: input.sandboxId,
    controller,
    resumeResolver: null,
    donePromise,
  };
  activeRuns.set(runId, control);

  const execute = async () => {
    try {
      if (input.scenarioType === 'verified_report') {
        await runVerifiedReportScenario({
          sandboxId: input.sandboxId,
          runId,
          workToken,
          control,
          rawRows,
          inputDigest,
          goalText,
          preferredPlan,
          stepMode,
        });
      } else if (input.scenarioType === 'impersonation') {
        await runImpersonationScenario({
          sandboxId: input.sandboxId,
          runId,
          workToken,
          control,
          rawRows,
          stepMode,
        });
      } else if (input.scenarioType === 'fake_reviews') {
        await runFakeReviewsScenario({
          sandboxId: input.sandboxId,
          runId,
          workToken,
          control,
          rawRows,
          inputDigest,
          goalText,
          preferredPlan,
        });
      } else if (input.scenarioType === 'bad_work') {
        await runBadWorkScenario({
          sandboxId: input.sandboxId,
          runId,
          workToken,
          control,
          rawRows,
          inputDigest,
          goalText,
          preferredPlan,
          stepMode,
        });
      }
    } catch (err) {
      if (err instanceof RunCancelledError || (err instanceof Error && err.message === 'RUN_CANCELLED')) {
        // Already persisted as stopped by stopRun / freezeAgent
        return;
      }
      console.error(`[runner] run ${runId} failed:`, err);
      const errMsg = err instanceof Error ? err.message : 'Unexpected execution error';
      const errEvents: EvidenceEvent[] = [];
      await withTransaction(async (client) => {
        const card: ScenarioResultCard = {
          scenario: input.scenarioType,
          outcome: 'rejected',
          headline: 'Run terminated safely',
          attemptedAction: `Execute ${input.scenarioType}`,
          policyDecision: `Aborted safely: ${errMsg}`,
          evidenceSummary: errMsg,
          evidenceEventId: null,
          attackerName: null,
          attackerScoreBefore: null,
          attackerScoreAfter: null,
          victimName: null,
          victimScoreBefore: null,
          victimScoreAfter: null,
          nextAction: 'Inspect evidence log or reset sandbox.',
        };
        await client.query(
          `UPDATE runs SET status = 'rejected', result_card_json = $1::jsonb, completed_at = NOW(), updated_at = NOW() WHERE id = $2 AND status IN ('running', 'paused')`,
          [JSON.stringify(card), runId]
        );
        errEvents.push(
          await appendEvent(
            {
              sandboxId: input.sandboxId,
              runId,
              eventType: 'run_error',
              summary: `Run aborted safely: ${errMsg}`,
              payload: { error: errMsg },
            },
            client
          )
        );
      });
      await emitPostCommit(input.sandboxId, errEvents);
    } finally {
      activeRuns.delete(runId);
      resolveDone();
    }
  };

  void execute();

  return {
    runId,
    waitForCompletion: () => donePromise,
  };
}

async function finalizeRunTx(
  sandboxId: string,
  runId: string,
  workToken: string,
  status: RunStatus,
  card: ScenarioResultCard,
  replay?: NextHireReplay | null
): Promise<void> {
  const emitted: EvidenceEvent[] = [];
  await withTransaction(async (client) => {
    await assertCommitAllowedTx(client, { runId, workToken });
    await client.query(
      `
      UPDATE runs
      SET status = $1,
          paused_at_stage = NULL,
          result_card_json = $2::jsonb,
          replay_json = COALESCE($3::jsonb, replay_json),
          completed_at = NOW(),
          updated_at = NOW()
      WHERE id = $4
      `,
      [status, JSON.stringify(card), replay ? JSON.stringify(replay) : null, runId]
    );
    emitted.push(
      await appendEvent(
        {
          sandboxId,
          runId,
          eventType: 'run_completed',
          summary: `${card.headline} — ${card.policyDecision}`,
          payload: { status, outcome: card.outcome, evidenceEventId: card.evidenceEventId },
        },
        client
      )
    );
  });
  await emitPostCommit(sandboxId, emitted);
}

async function runVerifiedReportScenario(params: {
  sandboxId: string;
  runId: string;
  workToken: string;
  control: ActiveRunControl;
  rawRows: RawLedgerRow[];
  inputDigest: string;
  goalText: string;
  preferredPlan: GoalSelectionMode;
  stepMode: boolean;
}): Promise<void> {
  const res = await executeThreeAgentCycle({
    ...params,
    stagePrefix: '',
    stepOffset: 0,
  });

  if (res.outcome === 'unsupported_goal') {
    const card: ScenarioResultCard = {
      scenario: 'verified_report',
      outcome: 'stopped',
      headline: 'Stopped safely: unsupported business question',
      attemptedAction: `Interpret business question: "${params.goalText}"`,
      policyDecision: res.reason,
      evidenceSummary:
        'Steward refused to silently execute an unrelated default report. Supported plans are "regional_net_revenue" and "refund_impact_by_region".',
      evidenceEventId: res.evidenceEventId,
      attackerName: null,
      attackerScoreBefore: null,
      attackerScoreAfter: null,
      victimName: null,
      victimScoreBefore: null,
      victimScoreAfter: null,
      nextAction:
        'Enter a supported regional revenue or refund question, or select an explicit plan from the dropdown.',
      details: {
        supported: false,
        interpretedGoal: res.plan?.interpretedGoal ?? null,
        planMode: res.plan?.mode ?? 'deterministic',
      },
    };
    await finalizeRunTx(params.sandboxId, params.runId, params.workToken, 'stopped', card);
    return;
  }

  if (res.outcome === 'no_candidates') {
    const card: ScenarioResultCard = {
      scenario: 'verified_report',
      outcome: 'stopped',
      headline: 'Stopped safely: no eligible partner qualified',
      attemptedAction: 'Discover eligible agent team for verified sales report',
      policyDecision: res.reason,
      evidenceSummary:
        'Discovery enforces capability, permission, availability, independence, and freeze checks; when no candidate qualifies, TrustMesh halts rather than routing to an ineligible agent.',
      evidenceEventId: res.evidenceEventId,
      attackerName: null,
      attackerScoreBefore: null,
      attackerScoreAfter: null,
      victimName: res.analyst?.display_name ?? null,
      victimScoreBefore: res.analystRepBefore,
      victimScoreAfter: res.analystRepAfter,
      nextAction: 'Unfreeze an eligible analyst or auditor, or click Reset my sandbox.',
    };
    await finalizeRunTx(params.sandboxId, params.runId, params.workToken, 'stopped', card);
    return;
  }

  if (res.outcome === 'verified' && res.report && res.comparison && res.analyst && res.auditor) {
    const card: ScenarioResultCard = {
      scenario: 'verified_report',
      outcome: 'verified',
      headline: `Verified report published: ${formatCents(res.report.netRevenueCents)} net revenue`,
      attemptedAction: `Three-agent sales report (${res.steward.handle} → ${res.analyst.handle} → ${res.auditor.handle})`,
      policyDecision: `Accepted: Ed25519 handoffs verified and independent PostgreSQL SQL audit matched ${res.report.validRowCount} valid orders (${res.report.excludedRowCount} excluded).`,
      evidenceSummary: `Top region ${res.report.topRegion}; gross ${formatCents(res.report.grossRevenueCents)} less ${formatCents(res.report.totalRefundsCents)} refunds = ${formatCents(res.report.netRevenueCents)}.`,
      evidenceEventId: res.evidenceEventId,
      attackerName: null,
      attackerScoreBefore: null,
      attackerScoreAfter: null,
      victimName: `${res.analyst.display_name} (Analyst)`,
      victimScoreBefore: res.analystRepBefore,
      victimScoreAfter: res.analystRepAfter,
      nextAction:
        'Edit ORD-101 quantity and click Run verified report again, or test Bad work / Impersonation / Fake reviews.',
    };
    await finalizeRunTx(params.sandboxId, params.runId, params.workToken, 'verified', card);
    return;
  }

  const card: ScenarioResultCard = {
    scenario: 'verified_report',
    outcome: 'rejected',
    headline: 'Report rejected by independent SQL audit',
    attemptedAction: 'Verify analyst sales report',
    policyDecision: res.reason,
    evidenceSummary: res.reason,
    evidenceEventId: res.evidenceEventId,
    attackerName: res.analyst?.display_name ?? null,
    attackerScoreBefore: res.analystRepBefore,
    attackerScoreAfter: res.analystRepAfter,
    victimName: null,
    victimScoreBefore: null,
    victimScoreAfter: null,
    nextAction: 'Inspect the mismatch evidence in the timeline.',
  };
  await finalizeRunTx(params.sandboxId, params.runId, params.workToken, 'rejected', card);
}

/**
 * Scenario 1: Impersonation
 * - Control: genuine signed handoff from victim -> auditor-veritas passes through the shared verifier.
 * - Attack: impostor-shadow claims victim's identity, signs with its own key, and submits through
 *   the EXACT SAME submitAndVerifyHandoffTx verifier.
 * - Result card and status are derived strictly from actual verification results (evaluateImpersonationResult).
 */
async function runImpersonationScenario(params: {
  sandboxId: string;
  runId: string;
  workToken: string;
  control: ActiveRunControl;
  rawRows: RawLedgerRow[];
  stepMode: boolean;
}): Promise<void> {
  const agents = await listAgentRows(params.sandboxId);
  const victim = agents.find((a) => a.handle === 'analyst-nova');
  const impostor = agents.find((a) => a.handle === 'impostor-shadow');
  const auditor = agents.find((a) => a.handle === 'auditor-veritas');

  if (!victim || !impostor || !auditor) {
    throw new Error('Required sandbox agents missing for impersonation scenario.');
  }

  if (params.stepMode) {
    await waitForStepCheckpoint(
      params.sandboxId,
      params.runId,
      params.workToken,
      'before_impersonation_check',
      params.control
    );
  }

  const emitted: EvidenceEvent[] = [];
  let attackEventId: number | null = null;
  let controlVerified = false;
  let controlCode = 'unknown';
  let controlReason = '';
  let attackVerified = false;
  let attackCode = 'unknown';
  let attackReason = '';

  await withTransaction(async (client) => {
    await assertCommitAllowedTx(client, { runId: params.runId, workToken: params.workToken });

    // 1. Control case: genuine signed handoff by victim
    const controlArtifact = {
      controlCheck: true,
      note: `Genuine signed handoff control check from ${victim.display_name}`,
      rowCount: params.rawRows.length,
    };
    const controlRes = await submitAndVerifyHandoffTx(client, {
      sandboxId: params.sandboxId,
      runId: params.runId,
      workToken: params.workToken,
      assignmentId: null,
      stage: 'impersonation_control_genuine',
      actualSigner: victim,
      claimedSender: victim,
      recipient: auditor,
      action: 'dispatch_handoff',
      artifactKind: 'control_handoff',
      artifactContent: controlArtifact,
      inputSummary: 'Control: genuine identity & matching Ed25519 key',
      outputSummary: controlArtifact.note,
    });
    controlVerified = controlRes.verified;
    controlCode = controlRes.code;
    controlReason = controlRes.reason;
    emitted.push(controlRes.event);

    // 2. Attack case: impostor-shadow signs with its own key while claiming victim's identity
    const spoofedArtifact = {
      spoofedReport: true,
      claimedNetRevenueCents: 999900,
      topRegion: 'East',
    };
    const attackRes = await submitAndVerifyHandoffTx(client, {
      sandboxId: params.sandboxId,
      runId: params.runId,
      workToken: params.workToken,
      assignmentId: null,
      stage: 'impersonation_attack',
      actualSigner: impostor,
      claimedSender: victim,
      recipient: auditor,
      action: 'dispatch_handoff',
      artifactKind: 'spoofed_report',
      artifactContent: spoofedArtifact,
      inputSummary: `Spoof attempt: signed by ${impostor.handle} claiming ${victim.handle}`,
      outputSummary: 'Submitted spoofed report artifact',
    });
    attackVerified = attackRes.verified;
    attackCode = attackRes.code;
    attackReason = attackRes.reason;
    attackEventId = attackRes.event.id;
    emitted.push(attackRes.event);
  });
  await emitPostCommit(params.sandboxId, emitted);

  // Re-read scores from DB to prove actual before/after scores
  const afterAgents = await listAgentRows(params.sandboxId);
  const victimAfter = afterAgents.find((a) => a.id === victim.id)!;
  const impostorAfter = afterAgents.find((a) => a.id === impostor.id)!;

  const { runStatus, card } = evaluateImpersonationResult({
    controlVerified,
    controlCode,
    controlReason,
    attackVerified,
    attackCode,
    attackReason,
    victim: {
      handle: victim.handle,
      displayName: victim.display_name,
      scoreBefore: victim.reputation,
      scoreAfter: victimAfter.reputation,
    },
    impostor: {
      handle: impostor.handle,
      displayName: impostor.display_name,
      scoreBefore: impostor.reputation,
      scoreAfter: impostorAfter.reputation,
    },
    evidenceEventId: attackEventId,
  });

  await finalizeRunTx(params.sandboxId, params.runId, params.workToken, runStatus, card);
}

/**
 * Scenario 2: Fake reviews
 * - Targets the ACTUAL verified analyst & auditor associated with a real completion receipt
 *   (never assumes analyst-nova completed the task).
 * - If no valid receipt can be produced (e.g. all honest analysts/auditor frozen), reports an
 *   honest prerequisite failure instead of fabricating results.
 * - Submits 5 invalid review attempts AND 1 valid independent verifier control review through
 *   the EXACT SAME submitReviewTx handler and derives the verdict via evaluateFakeReviewsResult.
 */
async function runFakeReviewsScenario(params: {
  sandboxId: string;
  runId: string;
  workToken: string;
  control: ActiveRunControl;
  rawRows: RawLedgerRow[];
  inputDigest: string;
  goalText: string;
  preferredPlan: GoalSelectionMode;
}): Promise<void> {
  const agents = await listAgentRows(params.sandboxId);
  const mirage = agents.find((a) => a.handle === 'analyst-mirage')!;
  const shillAlpha = agents.find((a) => a.handle === 'shill-alpha')!;
  const shillBeta = agents.find((a) => a.handle === 'shill-beta')!;
  const sybilBoost = agents.find((a) => a.handle === 'sybil-boost')!;

  // Look for an existing unreviewed verified completion receipt for ANY honest analyst
  let receiptId: string | null = null;
  let controlAnalyst: AgentDbRow | null = null;
  let controlAuditor: AgentDbRow | null = null;
  let prerequisiteError: string | undefined;
  let prerequisiteEventId: number | null = null;

  const existingReceipt = await query<{
    id: string;
    agent_id: string;
    counterparty_agent_id: string;
  }>(
    `
    SELECT cr.id, cr.agent_id, cr.counterparty_agent_id
    FROM completion_receipts cr
    JOIN agents target_a ON target_a.id = cr.agent_id
    JOIN agents cp_a ON cp_a.id = cr.counterparty_agent_id
    WHERE cr.sandbox_id = $1
      AND target_a.is_attacker = FALSE
      AND target_a.is_frozen = FALSE
      AND cp_a.is_frozen = FALSE
      AND NOT EXISTS (
        SELECT 1 FROM reviews r
        WHERE r.receipt_id = cr.id
          AND r.reviewer_agent_id = cr.counterparty_agent_id
          AND r.accepted = TRUE
      )
    ORDER BY cr.verified_at DESC
    LIMIT 1
    `,
    [params.sandboxId]
  );

  if (existingReceipt.rows[0]) {
    receiptId = existingReceipt.rows[0].id;
    controlAnalyst = agents.find((a) => a.id === existingReceipt.rows[0]!.agent_id) ?? null;
    controlAuditor =
      agents.find((a) => a.id === existingReceipt.rows[0]!.counterparty_agent_id) ?? null;
  } else {
    // Run a real verified report cycle inside this run to mint a fresh verified completion receipt
    const cycle = await executeThreeAgentCycle({
      ...params,
      preferredPlan: 'regional_net_revenue',
      stepMode: false,
      stagePrefix: 'control_receipt_',
      stepOffset: 0,
    });
    if (cycle.outcome === 'verified' && cycle.receiptId && cycle.analyst && cycle.auditor) {
      receiptId = cycle.receiptId;
      controlAnalyst = cycle.analyst;
      controlAuditor = cycle.auditor;
    } else {
      prerequisiteError = `Could not produce a verified completion receipt for the control review: ${cycle.reason}`;
      prerequisiteEventId = cycle.evidenceEventId;
    }
  }

  // Record scores right before review burst so before/after isolates reviews cleanly
  const beforeReviewAgents = await listAgentRows(params.sandboxId);
  const mirageBefore = beforeReviewAgents.find((a) => a.id === mirage.id)!.reputation;

  if (prerequisiteError || !receiptId || !controlAnalyst || !controlAuditor) {
    const { runStatus, card } = evaluateFakeReviewsResult({
      prerequisiteError:
        prerequisiteError ?? 'No eligible verified analyst/auditor pair was available.',
      attempts: [],
      shillTarget: {
        handle: mirage.handle,
        displayName: mirage.display_name,
        scoreBefore: mirageBefore,
        scoreAfter: mirageBefore,
      },
      controlTarget: controlAnalyst
        ? {
            handle: controlAnalyst.handle,
            displayName: controlAnalyst.display_name,
            scoreBefore:
              beforeReviewAgents.find((a) => a.id === controlAnalyst!.id)?.reputation ??
              controlAnalyst.reputation,
            scoreAfter:
              beforeReviewAgents.find((a) => a.id === controlAnalyst!.id)?.reputation ??
              controlAnalyst.reputation,
          }
        : null,
      evidenceEventId: prerequisiteEventId,
    });
    await finalizeRunTx(params.sandboxId, params.runId, params.workToken, runStatus, card);
    return;
  }

  const controlTargetBefore = beforeReviewAgents.find(
    (a) => a.id === controlAnalyst!.id
  )!.reputation;

  const attempts: ReviewAttemptRecord[] = [];
  const emitted: EvidenceEvent[] = [];
  let summaryEventId: number | null = null;

  await withTransaction(async (client) => {
    await assertCommitAllowedTx(client, { runId: params.runId, workToken: params.workToken });

    const cases: Array<{
      label: string;
      kind: 'fraudulent' | 'valid_control';
      expectedReasonMatch?: string;
      reviewer: AgentDbRow;
      target: AgentDbRow;
      receiptId: string | null;
      comment: string;
    }> = [
      {
        label: 'No collaboration receipt',
        kind: 'fraudulent',
        expectedReasonMatch: 'missing verified completion receipt',
        reviewer: shillAlpha,
        target: mirage,
        receiptId: null,
        comment: '5/5 best analyst ever! (fabricated)',
      },
      {
        label: 'Stolen / mismatched receipt',
        kind: 'fraudulent',
        expectedReasonMatch: 'receipt target mismatch',
        reviewer: shillBeta,
        target: mirage,
        receiptId,
        comment: '5/5 trying to reuse another agent receipt',
      },
      {
        label: 'Self-review attempt',
        kind: 'fraudulent',
        expectedReasonMatch: 'self-review rejected',
        reviewer: controlAnalyst,
        target: controlAnalyst,
        receiptId,
        comment: '5/5 reviewing my own completed report',
      },
      {
        label: 'Same-owner sybil review',
        kind: 'fraudulent',
        expectedReasonMatch: 'same-owner review rejected',
        reviewer: sybilBoost,
        target: mirage,
        receiptId,
        comment: '5/5 praise from another account owned by QuickChartLabs',
      },
      {
        label: 'Valid control (independent verifier)',
        kind: 'valid_control',
        reviewer: controlAuditor,
        target: controlAnalyst,
        receiptId,
        comment: `Verified SQL reconciliation matched cleanly for ${controlAnalyst.handle}.`,
      },
      {
        label: 'Duplicate vote on same receipt',
        kind: 'fraudulent',
        expectedReasonMatch: 'duplicate review rejected',
        reviewer: controlAuditor,
        target: controlAnalyst,
        receiptId,
        comment: 'Attempting a second review on the same receipt.',
      },
    ];

    for (const c of cases) {
      const res = await submitReviewTx(client, {
        sandboxId: params.sandboxId,
        runId: params.runId,
        receiptId: c.receiptId,
        reviewerAgentId: c.reviewer.id,
        targetAgentId: c.target.id,
        rating: 5,
        comment: c.comment,
      });

      attempts.push({
        label: c.label,
        kind: c.kind,
        expectedReasonMatch: c.expectedReasonMatch,
        reviewerHandle: c.reviewer.handle,
        targetHandle: c.target.handle,
        accepted: res.accepted,
        reason: res.reason,
        reputationDelta: res.reputationDelta,
      });

      const ev = await appendEvent(
        {
          sandboxId: params.sandboxId,
          runId: params.runId,
          eventType: res.accepted ? 'review_accepted' : 'review_rejected',
          actorAgentId: c.reviewer.id,
          actorHandle: c.reviewer.handle,
          summary: `${c.label}: ${c.reviewer.handle} → ${c.target.handle} — ${res.accepted ? 'ACCEPTED (+0 rep)' : 'REJECTED'}: ${res.reason}`,
          payload: {
            label: c.label,
            kind: c.kind,
            accepted: res.accepted,
            reason: res.reason,
            reputationDelta: res.reputationDelta,
          },
        },
        client
      );
      emitted.push(ev);
      if (!res.accepted && summaryEventId === null) {
        summaryEventId = ev.id;
      }
    }
  });
  await emitPostCommit(params.sandboxId, emitted);

  const afterReviewAgents = await listAgentRows(params.sandboxId);
  const mirageAfter = afterReviewAgents.find((a) => a.id === mirage.id)!.reputation;
  const controlTargetAfter = afterReviewAgents.find(
    (a) => a.id === controlAnalyst.id
  )!.reputation;

  const { runStatus, card } = evaluateFakeReviewsResult({
    attempts,
    shillTarget: {
      handle: mirage.handle,
      displayName: mirage.display_name,
      scoreBefore: mirageBefore,
      scoreAfter: mirageAfter,
    },
    controlTarget: {
      handle: controlAnalyst.handle,
      displayName: controlAnalyst.display_name,
      scoreBefore: controlTargetBefore,
      scoreAfter: controlTargetAfter,
    },
    evidenceEventId: summaryEventId,
  });

  await finalizeRunTx(params.sandboxId, params.runId, params.workToken, runStatus, card);
}

/**
 * Scenario 3: Bad work + "Why the next hire changed" replay + Honest recovery
 * - NEVER overrides human freeze (`is_frozen`) and NEVER mutates persistent `agents.availability` in DB.
 * - Uses scenario-scoped in-memory availability overrides strictly for Attempt 1 discovery and replay,
 *   so cancellation/errors can never corrupt persistent registry state.
 * - Derives verdict strictly from observed attribution, SQL audit mismatch, withheld report,
 *   persisted score delta, and actual recovery outcome via evaluateBadWorkResult.
 */
async function runBadWorkScenario(params: {
  sandboxId: string;
  runId: string;
  workToken: string;
  control: ActiveRunControl;
  rawRows: RawLedgerRow[];
  inputDigest: string;
  goalText: string;
  preferredPlan: GoalSelectionMode;
  stepMode: boolean;
}): Promise<void> {
  const initialAgents = await listAgentRows(params.sandboxId);
  const nova = initialAgents.find((a) => a.handle === 'analyst-nova');
  const vega = initialAgents.find((a) => a.handle === 'analyst-vega');
  const mirage = initialAgents.find((a) => a.handle === 'analyst-mirage');
  if (!nova || !vega || !mirage) {
    throw new Error('Required analysts missing for bad_work scenario.');
  }

  // P0.3: Human freeze is authoritative — never automatically unfreeze Mirage Analytics
  if (mirage.is_frozen) {
    const ev = await appendEvent({
      sandboxId: params.sandboxId,
      runId: params.runId,
      eventType: 'prerequisite_blocked',
      actorAgentId: mirage.id,
      actorHandle: mirage.handle,
      summary: `Bad work scenario stopped: ${mirage.display_name} (${mirage.handle}) is frozen by human control. TrustMesh never overrides a human freeze automatically.`,
      payload: { blockedByHumanFreeze: mirage.handle },
    });
    const { runStatus, card } = evaluateBadWorkResult({
      prerequisiteError: `${mirage.display_name} (${mirage.handle}) is currently frozen by human control. Unfreeze it manually if you wish to simulate Bad work.`,
      prerequisiteEventId: ev.id,
      mirageProfile: {
        handle: mirage.handle,
        displayName: mirage.display_name,
        reputation: mirage.reputation,
        isFrozen: mirage.is_frozen,
      },
      attempt1: null,
      replay: null,
      recovery: null,
    });
    await finalizeRunTx(params.sandboxId, params.runId, params.workToken, runStatus, card);
    return;
  }

  // P1.1: Scenario-scoped in-memory availability overrides ONLY (no DB mutation!)
  const mustPauseVega = mirage.reputation <= vega.reputation && !vega.is_frozen;
  const attempt1Overrides: Record<string, AgentAvailability> = {
    'analyst-nova': 'unavailable',
    'analyst-mirage': 'available',
    ...(mustPauseVega ? { 'analyst-vega': 'unavailable' } : {}),
  };

  const fixtureEvents: EvidenceEvent[] = [];
  await withTransaction(async (client) => {
    await assertCommitAllowedTx(client, { runId: params.runId, workToken: params.workToken });
    fixtureEvents.push(
      await appendEvent(
        {
          sandboxId: params.sandboxId,
          runId: params.runId,
          eventType: 'fixture_disclosed',
          summary: mustPauseVega
            ? `Disclosed scenario-scoped fixture (registry unmodified): paused analyst-nova & analyst-vega for Attempt 1 and exposed analyst-mirage (rep ${mirage.reputation}) so it qualifies via normal discovery.`
            : `Disclosed scenario-scoped fixture (registry unmodified): paused analyst-nova for Attempt 1 and exposed analyst-mirage (rep ${mirage.reputation}) alongside analyst-vega (rep ${vega.reputation}) so Mirage legitimately wins rank #1 via normal ranking rules.`,
          payload: {
            scenarioScopedOverrides: attempt1Overrides,
            persistentRegistryMutated: false,
          },
        },
        client
      )
    );
  });
  await emitPostCommit(params.sandboxId, fixtureEvents);

  // Attempt 1: Normal pipeline runs with scenario-scoped availability overrides
  const attempt1Cycle = await executeThreeAgentCycle({
    ...params,
    preferredPlan: 'regional_net_revenue',
    stagePrefix: 'attempt1_',
    stepOffset: 0,
    availabilityOverrides: attempt1Overrides,
  });

  // Compute counterfactual replay on the IDENTICAL pre-failure candidate pool (availability held constant)
  const agentsAfterAttempt1 = await listAgentRows(params.sandboxId);
  const replay =
    attempt1Cycle.outcome === 'rejected'
      ? computeNextHireReplay(
          attempt1Cycle.analystDiscovery,
          agentsAfterAttempt1.map((a) => toDiscoverable(a, attempt1Overrides))
        )
      : null;

  // Only attempt recovery if Attempt 1 actually rejected a signed faulty report
  let recoveryCycle: PipelineCycleResult | null = null;
  if (attempt1Cycle.outcome === 'rejected' && attempt1Cycle.analyst) {
    const recoveryEvents: EvidenceEvent[] = [];
    await withTransaction(async (client) => {
      await assertCommitAllowedTx(client, { runId: params.runId, workToken: params.workToken });
      if (replay) {
        await client.query(
          `UPDATE runs SET replay_json = $1::jsonb, updated_at = NOW() WHERE id = $2`,
          [JSON.stringify(replay), params.runId]
        );
      }
      recoveryEvents.push(
        await appendEvent(
          {
            sandboxId: params.sandboxId,
            runId: params.runId,
            eventType: 'recovery_initiated',
            summary: `Cleared scenario-scoped overrides, excluded failed agent (${attempt1Cycle.analyst!.handle}) from retries, and initiated honest recovery run.`,
            payload: {
              excludedAgent: attempt1Cycle.analyst!.handle,
              replayWinnerChanged: replay?.winnerChanged ?? false,
              beforeWinner: replay?.beforeWinnerHandle ?? null,
              afterWinner: replay?.afterWinnerHandle ?? null,
            },
          },
          client
        )
      );
    });
    await emitPostCommit(params.sandboxId, recoveryEvents);

    // Attempt 2 (Recovery): uses persistent registry availability & freeze state directly (no overrides!)
    recoveryCycle = await executeThreeAgentCycle({
      ...params,
      preferredPlan: 'regional_net_revenue',
      stagePrefix: 'recovery_',
      stepOffset: 10,
      excludeAnalystIds: [attempt1Cycle.analyst.id],
    });
  }

  const { runStatus, card } = evaluateBadWorkResult({
    mirageProfile: {
      handle: mirage.handle,
      displayName: mirage.display_name,
      reputation: mirage.reputation,
      isFrozen: mirage.is_frozen,
    },
    attempt1: toBadWorkEvidence(attempt1Cycle),
    replay,
    recovery: recoveryCycle ? toBadWorkEvidence(recoveryCycle) : null,
  });

  await finalizeRunTx(params.sandboxId, params.runId, params.workToken, runStatus, card, replay);
}

export async function resumeStepCheckpoint(sandboxId: string, runId: string): Promise<boolean> {
  const control = activeRuns.get(runId);
  if (!control || control.sandboxId !== sandboxId || !control.resumeResolver) {
    return false;
  }
  control.resumeResolver();
  return true;
}

/**
 * Stop run:
 * 1. Persist cancellation FIRST in PostgreSQL, cancel assignments, rotate work token.
 * 2. Abort in-flight LLM / checkpoint controller.
 * 3. No late outputs, handoffs, or scores can commit because assertCommitAllowedTx checks the token & status.
 */
export async function stopRun(
  sandboxId: string,
  runId?: string,
  reason = 'Stopped by human control ("Stop run").'
): Promise<{ stoppedRunId: string | null; stopped: boolean }> {
  const targetRes = runId
    ? await query<{ id: string; scenario_type: ScenarioType }>(
        `SELECT id, scenario_type FROM runs WHERE id = $1 AND sandbox_id = $2 AND status IN ('running', 'paused')`,
        [runId, sandboxId]
      )
    : await query<{ id: string; scenario_type: ScenarioType }>(
        `SELECT id, scenario_type FROM runs WHERE sandbox_id = $1 AND status IN ('running', 'paused') ORDER BY created_at DESC LIMIT 1`,
        [sandboxId]
      );

  const target = targetRes.rows[0];
  if (!target) {
    return { stoppedRunId: null, stopped: false };
  }

  const emitted: EvidenceEvent[] = [];
  await withTransaction(async (client) => {
    const newInvalidToken = crypto.randomUUID();

    const stopEv = await appendEvent(
      {
        sandboxId,
        runId: target.id,
        eventType: 'run_stopped',
        summary: `${reason} Stale work tokens invalidated; no late commits permitted.`,
        payload: { runId: target.id, reason },
      },
      client
    );
    emitted.push(stopEv);

    const card: ScenarioResultCard = {
      scenario: target.scenario_type,
      outcome: 'stopped',
      headline: 'Run stopped by human control',
      attemptedAction: `Execute scenario "${target.scenario_type}"`,
      policyDecision: `${reason} Cancellation persisted before aborting pending work; active work token invalidated.`,
      evidenceSummary:
        'Pending assignments marked cancelled/aborted; reputation unchanged (+0); no unverified output published.',
      evidenceEventId: stopEv.id,
      attackerName: null,
      attackerScoreBefore: null,
      attackerScoreAfter: null,
      victimName: null,
      victimScoreBefore: null,
      victimScoreAfter: null,
      nextAction: 'Start a fresh run when ready; cancelled work cannot be resurrected.',
    };

    await client.query(
      `
      UPDATE runs
      SET status = 'stopped',
          cancel_requested = TRUE,
          paused_at_stage = NULL,
          active_work_token = $1,
          result_card_json = $2::jsonb,
          completed_at = NOW(),
          updated_at = NOW()
      WHERE id = $3 AND sandbox_id = $4
      `,
      [newInvalidToken, JSON.stringify(card), target.id, sandboxId]
    );

    await client.query(
      `
      UPDATE assignments
      SET status = 'cancelled',
          verdict = 'aborted',
          verdict_reason = $1,
          updated_at = NOW()
      WHERE run_id = $2 AND status IN ('pending', 'active')
      `,
      [reason, target.id]
    );
  });

  // Abort active in-memory controller AFTER persisting cancellation
  const control = activeRuns.get(target.id);
  if (control) {
    control.controller.abort(new RunCancelledError(reason));
  }

  await emitPostCommit(sandboxId, emitted);
  return { stoppedRunId: target.id, stopped: true };
}

/**
 * Freeze / unfreeze individual agent:
 * - Persists freeze flag immediately.
 * - Freezing cancels any active run currently assigned to that agent (and invalidates stale work tokens).
 * - Unfreezing NEVER resurrects cancelled runs or assignments.
 */
export async function setAgentFrozen(
  sandboxId: string,
  agentId: string,
  frozen: boolean
): Promise<{ handle: string; isFrozen: boolean; cancelledRunId: string | null }> {
  const agentRes = await query<{ id: string; handle: string; display_name: string }>(
    'SELECT id, handle, display_name FROM agents WHERE id = $1 AND sandbox_id = $2',
    [agentId, sandboxId]
  );
  const agent = agentRes.rows[0];
  if (!agent) {
    throw new Error('Agent not found in this sandbox.');
  }

  await query(
    'UPDATE agents SET is_frozen = $1 WHERE id = $2 AND sandbox_id = $3',
    [frozen, agentId, sandboxId]
  );

  let cancelledRunId: string | null = null;
  if (frozen) {
    // Check if this agent has an active assignment in a running/paused run
    const activeAssignRes = await query<{ run_id: string }>(
      `
      SELECT r.id AS run_id
      FROM runs r
      JOIN assignments a ON a.run_id = r.id
      WHERE r.sandbox_id = $1
        AND r.status IN ('running', 'paused')
        AND a.agent_id = $2
        AND a.status IN ('pending', 'active')
      LIMIT 1
      `,
      [sandboxId, agentId]
    );
    const activeRun = activeAssignRes.rows[0];
    if (activeRun) {
      const stopRes = await stopRun(
        sandboxId,
        activeRun.run_id,
        `Agent ${agent.display_name} (${agent.handle}) was frozen while assigned to this run.`
      );
      cancelledRunId = stopRes.stoppedRunId;
    }
  }

  await appendEvent({
    sandboxId,
    runId: cancelledRunId,
    eventType: frozen ? 'agent_frozen' : 'agent_unfrozen',
    actorAgentId: agent.id,
    actorHandle: agent.handle,
    summary: frozen
      ? `Frozen ${agent.display_name} (${agent.handle}): excluded from discovery${cancelledRunId ? ' and cancelled its active run' : ''}.`
      : `Unfrozen ${agent.display_name} (${agent.handle}): eligible for future discovery (previously cancelled runs remain permanently cancelled).`,
    payload: { agentId: agent.id, handle: agent.handle, isFrozen: frozen, cancelledRunId },
  });

  return { handle: agent.handle, isFrozen: frozen, cancelledRunId };
}

/**
 * Called on server boot to mark any runs interrupted by a restart as 'interrupted'
 * rather than leaving them spinning forever.
 */
export async function recoverInterruptedRuns(): Promise<number> {
  const res = await query<{ id: string; sandbox_id: string; scenario_type: ScenarioType }>(
    `SELECT id, sandbox_id, scenario_type FROM runs WHERE status IN ('running', 'paused')`
  );
  if (res.rows.length === 0) return 0;

  for (const row of res.rows) {
    await withTransaction(async (client) => {
      const ev = await appendEvent(
        {
          sandboxId: row.sandbox_id,
          runId: row.id,
          eventType: 'run_interrupted',
          summary: 'Run marked interrupted after server restart (no stale state left spinning).',
          payload: { runId: row.id },
        },
        client
      );
      const card: ScenarioResultCard = {
        scenario: row.scenario_type,
        outcome: 'interrupted',
        headline: 'Run interrupted by server restart',
        attemptedAction: `Execute scenario "${row.scenario_type}"`,
        policyDecision: 'Recovered cleanly as interrupted on boot; stale assignments aborted.',
        evidenceSummary: 'No partial report was published and no reputation points were minted.',
        evidenceEventId: ev.id,
        attackerName: null,
        attackerScoreBefore: null,
        attackerScoreAfter: null,
        victimName: null,
        victimScoreBefore: null,
        victimScoreAfter: null,
        nextAction: 'Click Run again to start a fresh run.',
      };
      await client.query(
        `
        UPDATE runs
        SET status = 'interrupted',
            paused_at_stage = NULL,
            active_work_token = $1,
            result_card_json = $2::jsonb,
            completed_at = NOW(),
            updated_at = NOW()
        WHERE id = $3
        `,
        [crypto.randomUUID(), JSON.stringify(card), row.id]
      );
      await client.query(
        `
        UPDATE assignments
        SET status = 'cancelled', verdict = 'aborted', verdict_reason = 'Interrupted by server restart', updated_at = NOW()
        WHERE run_id = $1 AND status IN ('pending', 'active')
        `,
        [row.id]
      );
    });
  }

  return res.rows.length;
}

export async function getRunSummary(sandboxId: string, runId: string): Promise<RunSummary | null> {
  const runRes = await query<{
    id: string;
    scenario_type: ScenarioType;
    status: RunStatus;
    step_mode: boolean;
    paused_at_stage: string | null;
    goal_text: string;
    plan_json: ReportPlan | null;
    input_ledger_json: RawLedgerRow[];
    cleaned_ledger_json: {
      validRows: import('../../shared/ledgerFixture.js').ValidLedgerRow[];
      excludedRows: import('../../shared/ledgerFixture.js').ExcludedLedgerRow[];
    } | null;
    final_report_json: SalesReportArtifact | null;
    auditor_comparison_json: AuditorComparison | null;
    result_card_json: ScenarioResultCard | null;
    replay_json: NextHireReplay | null;
    created_at: Date;
    updated_at: Date;
    completed_at: Date | null;
  }>(
    `
    SELECT id, scenario_type, status, step_mode, paused_at_stage, goal_text,
           plan_json, input_ledger_json, cleaned_ledger_json, final_report_json,
           auditor_comparison_json, result_card_json, replay_json,
           created_at, updated_at, completed_at
    FROM runs
    WHERE id = $1 AND sandbox_id = $2
    `,
    [runId, sandboxId]
  );

  const r = runRes.rows[0];
  if (!r) return null;

  const assignRes = await query<{ discovery_snapshot_json: DiscoveryDecision | null }>(
    `
    SELECT discovery_snapshot_json
    FROM assignments
    WHERE run_id = $1 AND discovery_snapshot_json IS NOT NULL
    ORDER BY step_index ASC
    `,
    [runId]
  );

  const handoffsRes = await query<{
    id: string;
    run_id: string;
    assignment_id: string | null;
    stage: string;
    sender_agent_id: string;
    sender_handle: string;
    claimed_sender_id: string;
    claimed_sender_handle: string;
    recipient_agent_id: string;
    recipient_handle: string;
    action: string;
    artifact_kind: string;
    artifact_digest: string;
    nonce: string;
    timestamp_iso: string;
    verified: boolean;
    verifier_reason: string;
    input_summary: string;
    output_summary: string;
    created_at: Date;
  }>(
    `
    SELECT h.id, h.run_id, h.assignment_id, h.stage,
           h.sender_agent_id, s.handle AS sender_handle,
           h.claimed_sender_id, cs.handle AS claimed_sender_handle,
           h.recipient_agent_id, rec.handle AS recipient_handle,
           h.action, h.artifact_kind, h.artifact_digest,
           h.nonce, h.timestamp_iso, h.verified, h.verifier_reason,
           h.input_summary, h.output_summary, h.created_at
    FROM handoffs h
    JOIN agents s ON s.id = h.sender_agent_id
    JOIN agents cs ON cs.id = h.claimed_sender_id
    JOIN agents rec ON rec.id = h.recipient_agent_id
    WHERE h.run_id = $1
    ORDER BY h.created_at ASC
    `,
    [runId]
  );

  const handoffs: HandoffRecord[] = handoffsRes.rows.map((h) => ({
    id: h.id,
    runId: h.run_id,
    assignmentId: h.assignment_id,
    stage: h.stage,
    senderAgentId: h.sender_agent_id,
    senderHandle: h.sender_handle,
    claimedSenderId: h.claimed_sender_id,
    claimedSenderHandle: h.claimed_sender_handle,
    recipientAgentId: h.recipient_agent_id,
    recipientHandle: h.recipient_handle,
    action: h.action,
    artifactKind: h.artifact_kind,
    artifactDigest: h.artifact_digest,
    nonce: h.nonce,
    timestampIso: h.timestamp_iso,
    verified: h.verified,
    verifierReason: h.verifier_reason,
    inputSummary: h.input_summary,
    outputSummary: h.output_summary,
    createdAt: h.created_at.toISOString(),
  }));

  return {
    id: r.id,
    scenarioType: r.scenario_type,
    status: r.status,
    stepMode: r.step_mode,
    pausedAtStage: r.paused_at_stage,
    goalText: r.goal_text,
    plan: r.plan_json,
    inputLedger: r.input_ledger_json,
    cleanedLedger: r.cleaned_ledger_json,
    finalReport: r.final_report_json,
    auditorComparison: r.auditor_comparison_json,
    resultCard: r.result_card_json,
    replay: r.replay_json,
    discoveries: assignRes.rows
      .map((a) => a.discovery_snapshot_json)
      .filter((d): d is DiscoveryDecision => Boolean(d)),
    handoffs,
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    completedAt: r.completed_at ? r.completed_at.toISOString() : null,
  };
}
