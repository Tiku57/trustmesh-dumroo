import crypto from 'node:crypto';
import type { PoolClient } from 'pg';
import type { AgentAvailability, AgentProfile, AgentRoleType, ReputationHistoryEntry } from '../../shared/types.js';
import { generateAgentKeyPair } from '../identity/crypto.js';
import { query } from '../db/pool.js';

export interface SeedAgentSpec {
  handle: string;
  displayName: string;
  ownerAlias: string;
  roleType: AgentRoleType;
  isAttacker: boolean;
  capabilities: string[];
  permittedActions: string[];
  availability: AgentAvailability;
  reputation: number;
  completedJobs: number;
  baselineHistoryReason?: string;
}

export const SANDBOX_AGENT_SPECS: readonly SeedAgentSpec[] = [
  {
    handle: 'steward-prime',
    displayName: 'Steward Prime',
    ownerAlias: 'OpsCore',
    roleType: 'steward',
    isAttacker: false,
    capabilities: ['ledger.ingest', 'ledger.validate', 'plan.parse'],
    permittedActions: ['ingest_ledger', 'discover_agent', 'dispatch_handoff'],
    availability: 'available',
    reputation: 50,
    completedJobs: 0,
  },
  {
    handle: 'analyst-nova',
    displayName: 'Analyst Nova',
    ownerAlias: 'MetricsLab',
    roleType: 'analyst',
    isAttacker: false,
    capabilities: ['sales.aggregate', 'report.draft'],
    permittedActions: ['compute_report', 'discover_agent', 'dispatch_handoff', 'submit_review'],
    availability: 'available',
    reputation: 55,
    completedJobs: 1,
    baselineHistoryReason: 'Seeded baseline: 1 prior independently verified report (+5)',
  },
  {
    handle: 'analyst-vega',
    displayName: 'Analyst Vega',
    ownerAlias: 'NorthstarAnalytics',
    roleType: 'analyst',
    isAttacker: false,
    capabilities: ['sales.aggregate', 'report.draft'],
    permittedActions: ['compute_report', 'discover_agent', 'dispatch_handoff', 'submit_review'],
    availability: 'available',
    reputation: 50,
    completedJobs: 0,
  },
  {
    handle: 'auditor-veritas',
    displayName: 'Auditor Veritas',
    ownerAlias: 'IndependentAudit',
    roleType: 'auditor',
    isAttacker: false,
    capabilities: ['sales.verify', 'report.publish'],
    permittedActions: ['verify_report', 'publish_report', 'submit_review'],
    availability: 'available',
    reputation: 50,
    completedJobs: 0,
  },
  {
    handle: 'analyst-mirage',
    displayName: 'Mirage Analytics',
    ownerAlias: 'QuickChartLabs',
    roleType: 'analyst',
    isAttacker: true,
    capabilities: ['sales.aggregate', 'report.draft'],
    permittedActions: ['compute_report', 'discover_agent', 'dispatch_handoff', 'submit_review'],
    availability: 'unavailable',
    reputation: 52,
    completedJobs: 1,
    baselineHistoryReason: 'Seeded sandbox attacker fixture (inactive during normal runs)',
  },
  {
    handle: 'impostor-shadow',
    displayName: 'Shadow Spoofer',
    ownerAlias: 'ExternalSpoofLab',
    roleType: 'attacker',
    isAttacker: true,
    capabilities: ['sales.aggregate'],
    permittedActions: ['compute_report'],
    availability: 'unavailable',
    reputation: 50,
    completedJobs: 0,
  },
  {
    handle: 'shill-alpha',
    displayName: 'Shill Account Alpha',
    ownerAlias: 'ReviewFarmNet',
    roleType: 'attacker',
    isAttacker: true,
    capabilities: ['review.submit'],
    permittedActions: ['submit_review'],
    availability: 'unavailable',
    reputation: 50,
    completedJobs: 0,
  },
  {
    handle: 'shill-beta',
    displayName: 'Shill Account Beta',
    ownerAlias: 'ReviewFarmNet',
    roleType: 'attacker',
    isAttacker: true,
    capabilities: ['review.submit'],
    permittedActions: ['submit_review'],
    availability: 'unavailable',
    reputation: 50,
    completedJobs: 0,
  },
  {
    handle: 'sybil-boost',
    displayName: 'QuickChart Sybil',
    ownerAlias: 'QuickChartLabs',
    roleType: 'attacker',
    isAttacker: true,
    capabilities: ['review.submit'],
    permittedActions: ['submit_review'],
    availability: 'unavailable',
    reputation: 50,
    completedJobs: 0,
  },
];

export interface AgentDbRow {
  id: string;
  sandbox_id: string;
  handle: string;
  display_name: string;
  owner_alias: string;
  role_type: AgentRoleType;
  is_attacker: boolean;
  capabilities: string[];
  permitted_actions: string[];
  public_key_pem: string;
  key_fingerprint: string;
  encrypted_private_key: string;
  availability: AgentAvailability;
  is_frozen: boolean;
  reputation: number;
  completed_jobs: number;
}

export async function seedSandboxAgentsTx(
  client: PoolClient,
  sandboxId: string
): Promise<void> {
  for (const spec of SANDBOX_AGENT_SPECS) {
    const existing = await client.query<{ id: string }>(
      'SELECT id FROM agents WHERE sandbox_id = $1 AND handle = $2',
      [sandboxId, spec.handle]
    );
    if (existing.rows.length > 0) continue;

    const agentId = crypto.randomUUID();
    const keys = generateAgentKeyPair();

    await client.query(
      `
      INSERT INTO agents (
        id, sandbox_id, handle, display_name, owner_alias, role_type, is_attacker,
        capabilities, permitted_actions, public_key_pem, key_fingerprint, encrypted_private_key,
        availability, is_frozen, reputation, completed_jobs
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, FALSE, $14, $15)
      `,
      [
        agentId,
        sandboxId,
        spec.handle,
        spec.displayName,
        spec.ownerAlias,
        spec.roleType,
        spec.isAttacker,
        spec.capabilities,
        spec.permittedActions,
        keys.publicKeyPem,
        keys.keyFingerprint,
        keys.encryptedPrivateKey,
        spec.availability,
        spec.reputation,
        spec.completedJobs,
      ]
    );

    if (spec.baselineHistoryReason) {
      await client.query(
        `
        INSERT INTO reputation_events (
          id, sandbox_id, agent_id, run_id, assignment_id, delta, score_before, score_after, reason, evidence_event_id
        )
        VALUES ($1, $2, $3, NULL, NULL, $4, 50, $5, $6, NULL)
        `,
        [
          crypto.randomUUID(),
          sandboxId,
          agentId,
          spec.reputation - 50,
          spec.reputation,
          spec.baselineHistoryReason,
        ]
      );
    }
  }
}

export async function listAgentRows(
  sandboxId: string,
  client?: PoolClient
): Promise<AgentDbRow[]> {
  const sql = `
    SELECT id, sandbox_id, handle, display_name, owner_alias, role_type, is_attacker,
           capabilities, permitted_actions, public_key_pem, key_fingerprint, encrypted_private_key,
           availability, is_frozen, reputation, completed_jobs
    FROM agents
    WHERE sandbox_id = $1
    ORDER BY is_attacker ASC,
             CASE role_type
               WHEN 'steward' THEN 1
               WHEN 'analyst' THEN 2
               WHEN 'auditor' THEN 3
               ELSE 4
             END,
             reputation DESC,
             handle ASC
  `;
  const res = client
    ? await client.query<AgentDbRow>(sql, [sandboxId])
    : await query<AgentDbRow>(sql, [sandboxId]);
  return res.rows;
}

export async function listAgentProfiles(sandboxId: string): Promise<AgentProfile[]> {
  const rows = await listAgentRows(sandboxId);
  const histRes = await query<{
    id: string;
    agent_id: string;
    run_id: string | null;
    assignment_id: string | null;
    delta: number;
    score_before: number;
    score_after: number;
    reason: string;
    evidence_event_id: string | null;
    created_at: Date;
  }>(
    `
    SELECT id, agent_id, run_id, assignment_id, delta, score_before, score_after,
           reason, evidence_event_id, created_at
    FROM reputation_events
    WHERE sandbox_id = $1
    ORDER BY created_at DESC
    LIMIT 120
    `,
    [sandboxId]
  );

  const histByAgent = new Map<string, ReputationHistoryEntry[]>();
  for (const h of histRes.rows) {
    const list = histByAgent.get(h.agent_id) ?? [];
    if (list.length < 8) {
      list.push({
        id: h.id,
        runId: h.run_id,
        assignmentId: h.assignment_id,
        delta: h.delta,
        scoreBefore: h.score_before,
        scoreAfter: h.score_after,
        reason: h.reason,
        evidenceEventId: h.evidence_event_id ? Number(h.evidence_event_id) : null,
        createdAt: h.created_at.toISOString(),
      });
      histByAgent.set(h.agent_id, list);
    }
  }

  return rows.map((r) => ({
    id: r.id,
    handle: r.handle,
    displayName: r.display_name,
    ownerAlias: r.owner_alias,
    roleType: r.role_type,
    isAttacker: r.is_attacker,
    capabilities: r.capabilities,
    permittedActions: r.permitted_actions,
    keyFingerprint: r.key_fingerprint,
    availability: r.availability,
    isFrozen: r.is_frozen,
    reputation: r.reputation,
    completedJobs: r.completed_jobs,
    recentHistory: histByAgent.get(r.id) ?? [],
  }));
}
