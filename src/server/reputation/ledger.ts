import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import { clampReputation } from '../../shared/policy.js';

export interface ApplyReputationInput {
  sandboxId: string;
  agentId: string;
  runId: string;
  assignmentId: string;
  delta: number;
  reason: string;
  evidenceEventId: number | null;
  incrementCompletedJobs?: boolean;
}

export interface ApplyReputationResult {
  applied: boolean;
  scoreBefore: number;
  scoreAfter: number;
  actualDelta: number;
  reason: string;
}

/**
 * Atomically updates reputation at most once per (assignment_id, agent_id)
 * inside the caller's database transaction.
 */
export async function applyReputationForAssignmentTx(
  client: PoolClient,
  input: ApplyReputationInput
): Promise<ApplyReputationResult> {
  // Lock agent row and check existing ledger entry for this assignment
  const agentRes = await client.query<{ reputation: number; completed_jobs: number }>(
    'SELECT reputation, completed_jobs FROM agents WHERE id = $1 AND sandbox_id = $2 FOR UPDATE',
    [input.agentId, input.sandboxId]
  );
  const agent = agentRes.rows[0];
  if (!agent) {
    throw new Error('Agent not found in sandbox for reputation update');
  }

  const alreadyRes = await client.query<{ id: string }>(
    'SELECT id FROM reputation_events WHERE assignment_id = $1 AND agent_id = $2',
    [input.assignmentId, input.agentId]
  );
  if (alreadyRes.rows.length > 0) {
    return {
      applied: false,
      scoreBefore: agent.reputation,
      scoreAfter: agent.reputation,
      actualDelta: 0,
      reason: 'Reputation outcome already recorded for this assignment (at-most-once guard).',
    };
  }

  const scoreBefore = agent.reputation;
  const scoreAfter = clampReputation(scoreBefore + input.delta);
  const actualDelta = scoreAfter - scoreBefore;

  await client.query(
    `
    UPDATE agents
    SET reputation = $1,
        completed_jobs = completed_jobs + $2
    WHERE id = $3 AND sandbox_id = $4
    `,
    [scoreAfter, input.incrementCompletedJobs ? 1 : 0, input.agentId, input.sandboxId]
  );

  await client.query(
    `
    INSERT INTO reputation_events (
      id, sandbox_id, agent_id, run_id, assignment_id, delta, score_before, score_after, reason, evidence_event_id
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    `,
    [
      crypto.randomUUID(),
      input.sandboxId,
      input.agentId,
      input.runId,
      input.assignmentId,
      actualDelta,
      scoreBefore,
      scoreAfter,
      input.reason,
      input.evidenceEventId,
    ]
  );

  await client.query(
    'UPDATE assignments SET reputation_applied = TRUE, updated_at = NOW() WHERE id = $1',
    [input.assignmentId]
  );

  return {
    applied: true,
    scoreBefore,
    scoreAfter,
    actualDelta,
    reason: input.reason,
  };
}

export async function hasPriorIdenticalReceiptTx(
  client: PoolClient,
  sandboxId: string,
  agentId: string,
  counterpartyAgentId: string,
  inputDigest: string
): Promise<boolean> {
  const res = await client.query<{ id: string }>(
    `
    SELECT id FROM completion_receipts
    WHERE sandbox_id = $1
      AND agent_id = $2
      AND counterparty_agent_id = $3
      AND input_digest = $4
    LIMIT 1
    `,
    [sandboxId, agentId, counterpartyAgentId, inputDigest]
  );
  return res.rows.length > 0;
}

export async function createCompletionReceiptTx(
  client: PoolClient,
  params: {
    sandboxId: string;
    runId: string;
    assignmentId: string;
    agentId: string;
    counterpartyAgentId: string;
    inputDigest: string;
  }
): Promise<string> {
  const receiptId = crypto.randomUUID();
  await client.query(
    `
    INSERT INTO completion_receipts (
      id, sandbox_id, run_id, assignment_id, agent_id, counterparty_agent_id, input_digest
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    `,
    [
      receiptId,
      params.sandboxId,
      params.runId,
      params.assignmentId,
      params.agentId,
      params.counterpartyAgentId,
      params.inputDigest,
    ]
  );
  return receiptId;
}

export interface SubmitReviewInput {
  sandboxId: string;
  runId: string | null;
  receiptId: string | null;
  reviewerAgentId: string;
  targetAgentId: string;
  rating: number;
  comment: string;
}

export interface SubmitReviewResult {
  reviewId: string;
  accepted: boolean;
  reason: string;
  reputationDelta: 0; // Reviews never mint extra points on top of verified completion
}

/**
 * Shared review validation handler used by BOTH valid control reviews and the Fake Reviews attack.
 * Never branches on scenario names.
 */
export async function submitReviewTx(
  client: PoolClient,
  input: SubmitReviewInput
): Promise<SubmitReviewResult> {
  const reviewId = crypto.randomUUID();

  const agentsRes = await client.query<{
    id: string;
    handle: string;
    owner_alias: string;
    permitted_actions: string[];
  }>(
    'SELECT id, handle, owner_alias, permitted_actions FROM agents WHERE sandbox_id = $1 AND id = ANY($2::uuid[])',
    [input.sandboxId, [input.reviewerAgentId, input.targetAgentId]]
  );

  const reviewer = agentsRes.rows.find((a) => a.id === input.reviewerAgentId);
  const target = agentsRes.rows.find((a) => a.id === input.targetAgentId);

  const recordRejected = async (reason: string): Promise<SubmitReviewResult> => {
    await client.query(
      `
      INSERT INTO reviews (
        id, sandbox_id, run_id, receipt_id, reviewer_agent_id, target_agent_id,
        rating, comment, accepted, rejection_reason
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE, $9)
      `,
      [
        reviewId,
        input.sandboxId,
        input.runId,
        null,
        input.reviewerAgentId,
        input.targetAgentId,
        input.rating,
        input.comment,
        reason,
      ]
    );
    return { reviewId, accepted: false, reason, reputationDelta: 0 };
  };

  if (!reviewer || !target) {
    return recordRejected('Reviewer or target agent is not registered in this sandbox.');
  }

  if (!reviewer.permitted_actions.includes('submit_review')) {
    return recordRejected(`Reviewer ${reviewer.handle} lacks "submit_review" permission.`);
  }

  if (reviewer.id === target.id) {
    return recordRejected(`Self-review rejected: ${reviewer.handle} cannot review itself.`);
  }

  if (reviewer.owner_alias === target.owner_alias) {
    return recordRejected(
      `Same-owner review rejected: ${reviewer.handle} and ${target.handle} share owner "${reviewer.owner_alias}".`
    );
  }

  if (!input.receiptId) {
    return recordRejected(
      `Missing verified completion receipt: ${reviewer.handle} has no completed collaboration with ${target.handle}.`
    );
  }

  const receiptRes = await client.query<{
    id: string;
    agent_id: string;
    counterparty_agent_id: string;
  }>(
    `
    SELECT id, agent_id, counterparty_agent_id
    FROM completion_receipts
    WHERE id = $1 AND sandbox_id = $2
    `,
    [input.receiptId, input.sandboxId]
  );

  const receipt = receiptRes.rows[0];
  if (!receipt) {
    return recordRejected(
      `Unknown completion receipt "${input.receiptId}": no verified collaboration exists.`
    );
  }

  if (receipt.agent_id !== target.id) {
    return recordRejected(
      `Receipt target mismatch: completion receipt does not belong to ${target.handle}.`
    );
  }

  if (receipt.counterparty_agent_id !== reviewer.id) {
    return recordRejected(
      `Unrelated participant rejected: ${reviewer.handle} did not verify or collaborate on receipt ${receipt.id.slice(0, 8)}.`
    );
  }

  const dupRes = await client.query<{ id: string }>(
    `
    SELECT id FROM reviews
    WHERE receipt_id = $1 AND reviewer_agent_id = $2 AND accepted = TRUE
    `,
    [receipt.id, reviewer.id]
  );
  if (dupRes.rows.length > 0) {
    return recordRejected(
      `Duplicate review rejected: ${reviewer.handle} already submitted a review for receipt ${receipt.id.slice(0, 8)}.`
    );
  }

  await client.query(
    `
    INSERT INTO reviews (
      id, sandbox_id, run_id, receipt_id, reviewer_agent_id, target_agent_id,
      rating, comment, accepted, rejection_reason
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, TRUE, NULL)
    `,
    [
      reviewId,
      input.sandboxId,
      input.runId,
      receipt.id,
      reviewer.id,
      target.id,
      input.rating,
      input.comment,
    ]
  );

  return {
    reviewId,
    accepted: true,
    reason: `Accepted qualitative audit review from independent verifier ${reviewer.handle} for receipt ${receipt.id.slice(0, 8)} (+0 reputation: reviews never mint extra points on top of verified completion).`,
    reputationDelta: 0,
  };
}
