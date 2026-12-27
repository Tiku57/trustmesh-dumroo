-- 001_init.sql: TrustMesh core PostgreSQL schema (idempotent)

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS sandboxes (
  id UUID PRIMARY KEY,
  session_token_hash TEXT NOT NULL UNIQUE,
  editable_quantity INTEGER NOT NULL DEFAULT 2,
  selected_goal TEXT NOT NULL DEFAULT 'regional_net_revenue',
  goal_text TEXT NOT NULL DEFAULT 'Compute net revenue by region and identify the top region.',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS agents (
  id UUID PRIMARY KEY,
  sandbox_id UUID NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
  handle TEXT NOT NULL,
  display_name TEXT NOT NULL,
  owner_alias TEXT NOT NULL,
  role_type TEXT NOT NULL CHECK (role_type IN ('steward', 'analyst', 'auditor', 'attacker')),
  is_attacker BOOLEAN NOT NULL DEFAULT FALSE,
  capabilities TEXT[] NOT NULL,
  permitted_actions TEXT[] NOT NULL,
  public_key_pem TEXT NOT NULL,
  key_fingerprint TEXT NOT NULL,
  encrypted_private_key TEXT NOT NULL,
  availability TEXT NOT NULL CHECK (availability IN ('available', 'busy', 'unavailable')) DEFAULT 'available',
  is_frozen BOOLEAN NOT NULL DEFAULT FALSE,
  reputation INTEGER NOT NULL DEFAULT 50 CHECK (reputation >= 0 AND reputation <= 100),
  completed_jobs INTEGER NOT NULL DEFAULT 0 CHECK (completed_jobs >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (sandbox_id, handle)
);

CREATE INDEX IF NOT EXISTS idx_agents_sandbox ON agents(sandbox_id);

CREATE TABLE IF NOT EXISTS runs (
  id UUID PRIMARY KEY,
  sandbox_id UUID NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
  scenario_type TEXT NOT NULL CHECK (scenario_type IN ('verified_report', 'impersonation', 'fake_reviews', 'bad_work')),
  status TEXT NOT NULL CHECK (status IN ('running', 'paused', 'verified', 'rejected', 'stopped', 'interrupted')),
  step_mode BOOLEAN NOT NULL DEFAULT FALSE,
  paused_at_stage TEXT,
  goal_text TEXT NOT NULL,
  plan_json JSONB,
  input_ledger_json JSONB NOT NULL,
  cleaned_ledger_json JSONB,
  input_digest TEXT NOT NULL,
  final_report_json JSONB,
  auditor_comparison_json JSONB,
  result_card_json JSONB,
  replay_json JSONB,
  active_work_token UUID NOT NULL,
  cancel_requested BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_runs_sandbox_created ON runs(sandbox_id, created_at DESC);

CREATE TABLE IF NOT EXISTS run_ledger_rows (
  id BIGSERIAL PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  sandbox_id UUID NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
  row_index INTEGER NOT NULL,
  order_id TEXT NOT NULL,
  region TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,
  refund_cents INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_run_ledger_rows_run ON run_ledger_rows(run_id, row_index);

CREATE TABLE IF NOT EXISTS assignments (
  id UUID PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  sandbox_id UUID NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
  step_index INTEGER NOT NULL,
  stage TEXT NOT NULL,
  agent_id UUID REFERENCES agents(id) ON DELETE SET NULL,
  work_token UUID NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'completed', 'rejected', 'cancelled')),
  discovery_snapshot_json JSONB,
  verdict TEXT CHECK (verdict IN ('verified', 'rejected', 'aborted')),
  verdict_reason TEXT,
  reputation_applied BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_assignments_run ON assignments(run_id, step_index);

CREATE TABLE IF NOT EXISTS artifacts (
  id UUID PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  sandbox_id UUID NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
  assignment_id UUID REFERENCES assignments(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  content_json JSONB NOT NULL,
  digest_sha256 TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_artifacts_run ON artifacts(run_id, created_at);

CREATE TABLE IF NOT EXISTS handoffs (
  id UUID PRIMARY KEY,
  run_id UUID NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  sandbox_id UUID NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
  assignment_id UUID REFERENCES assignments(id) ON DELETE SET NULL,
  stage TEXT NOT NULL,
  sender_agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  claimed_sender_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  recipient_agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  action TEXT NOT NULL,
  artifact_id UUID REFERENCES artifacts(id) ON DELETE SET NULL,
  artifact_kind TEXT NOT NULL,
  artifact_digest TEXT NOT NULL,
  timestamp_iso TEXT NOT NULL,
  nonce TEXT NOT NULL UNIQUE,
  signature_b64 TEXT NOT NULL,
  verified BOOLEAN NOT NULL,
  verifier_reason TEXT NOT NULL,
  input_summary TEXT NOT NULL DEFAULT '',
  output_summary TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_handoffs_run ON handoffs(run_id, created_at);

CREATE TABLE IF NOT EXISTS events (
  id BIGSERIAL PRIMARY KEY,
  sandbox_id UUID NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
  run_id UUID REFERENCES runs(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  actor_agent_id UUID REFERENCES agents(id) ON DELETE SET NULL,
  summary TEXT NOT NULL,
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_events_sandbox_id ON events(sandbox_id, id ASC);

CREATE TABLE IF NOT EXISTS reputation_events (
  id UUID PRIMARY KEY,
  sandbox_id UUID NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  run_id UUID REFERENCES runs(id) ON DELETE CASCADE,
  assignment_id UUID REFERENCES assignments(id) ON DELETE SET NULL,
  delta INTEGER NOT NULL,
  score_before INTEGER NOT NULL,
  score_after INTEGER NOT NULL,
  reason TEXT NOT NULL,
  evidence_event_id BIGINT REFERENCES events(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reputation_once_per_assignment
  ON reputation_events(assignment_id, agent_id)
  WHERE assignment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reputation_events_agent ON reputation_events(agent_id, created_at DESC);

CREATE TABLE IF NOT EXISTS completion_receipts (
  id UUID PRIMARY KEY,
  sandbox_id UUID NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
  run_id UUID NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  assignment_id UUID NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
  agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  counterparty_agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  input_digest TEXT NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (assignment_id)
);

CREATE INDEX IF NOT EXISTS idx_receipts_pair_digest
  ON completion_receipts(sandbox_id, agent_id, counterparty_agent_id, input_digest);

CREATE TABLE IF NOT EXISTS reviews (
  id UUID PRIMARY KEY,
  sandbox_id UUID NOT NULL REFERENCES sandboxes(id) ON DELETE CASCADE,
  run_id UUID REFERENCES runs(id) ON DELETE CASCADE,
  receipt_id UUID REFERENCES completion_receipts(id) ON DELETE SET NULL,
  reviewer_agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  target_agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment TEXT NOT NULL,
  accepted BOOLEAN NOT NULL,
  rejection_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_unique_accepted_receipt
  ON reviews(receipt_id, reviewer_agent_id)
  WHERE accepted = TRUE AND receipt_id IS NOT NULL;
