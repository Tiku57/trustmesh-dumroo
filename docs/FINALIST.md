# TrustMesh — 15-Minute Finalist Call Cheat Sheet

## 1. Core Data Flow (2-Minute Explanation)
1. **Isolated Visitor Sandbox** (`src/server/session/sandbox.ts`): First request sets an HMAC-signed HttpOnly cookie (`trustmesh_sid`), creates a `sandboxes` row, and seeds 9 agents (4 core honest agents + 5 labeled sandbox attackers) with separate Ed25519 keypairs encrypted at rest via AES-256-GCM.
2. **Steward → Analyst → Auditor Pipeline** (`src/server/runner/orchestrator.ts`):
   - **Steward** (`src/server/agents/runtime.ts`) interprets the synthetic business question via `planner/llm.ts` (`'auto'` interprets the typed question via live Gemini/OpenAI or deterministic intent parser, rejecting unsupported questions honestly; explicit dropdown plan is authoritative and discloses any wording conflict) and validates raw rows (`src/shared/ledgerFixture.ts`). Reputation `input_digest` is computed from the **actual resolved computation plan**.
   - **Discovery** (`src/server/discovery/engine.ts`) filters agents at runtime by sandbox, capabilities, permitted action, availability, freeze state, and owner independence, then ranks by `reputation * 10 + min(completedJobs, 20)` with `handle ASC` tie-break.
   - **Signed Handoffs** (`src/server/identity/crypto.ts`) canonicalize `{ senderId, recipientId, sandboxId, runId, action, artifactDigest, timestampIso, nonce }` and sign/verify with Node `crypto` Ed25519. Nonce uniqueness is enforced transactionally by `handoffs.nonce UNIQUE`.
   - **Independent Auditor** (`src/server/verifier/auditorSql.ts`) reads immutable `run_ledger_rows` and independently reconciles **every displayed field** via PostgreSQL SQL CTEs (`planType`, valid/excluded counts & exact order ID membership, exact region set without missing/extra/duplicate regions, per-region order count, gross, refunds, net, SQL-computed `ROUND()` refund %, top region, highest-refund region). Verified financial summaries are always rendered deterministically from SQL-reconciled figures; optional AI commentary is consistency-checked and labeled separately as unverified qualitative notes.
   - **Transactional Reputation** (`src/server/reputation/ledger.ts`) updates scores inside the exact same DB transaction as the verdict, guarded by `UNIQUE(assignment_id, agent_id)` so each outcome applies at most once.

## 2. Where Each Defense Lives
- **Impersonation**: `verifyHandoffEnvelope` in `src/server/identity/crypto.ts` + `submitAndVerifyHandoffTx` in `src/server/runner/orchestrator.ts` + `evaluateImpersonationResult` in `src/server/runner/scenarioEvaluator.ts`. Verifies Ed25519 signature against the **claimed sender's registered public key**, SHA-256 payload digest, freshness window, permissions, freeze flag, and DB unique nonce. Only reports success when BOTH genuine control passes AND spoof fails with 0 victim penalty; otherwise reports `DEFENSE FAILED` or `inconclusive`.
- **Fake reviews**: `submitReviewTx` in `src/server/reputation/ledger.ts` + `evaluateFakeReviewsResult` in `src/server/runner/scenarioEvaluator.ts`. Targets the **actual** verified analyst & auditor on the real `completion_receipts` row (never hardcodes `analyst-nova`), enforces no self-review, no same-owner review (`owner_alias`), unique accepted review per `(receipt_id, reviewer_id)`, `+0` reputation delta, and honest prerequisite failure if no receipt can be minted.
- **Bad work + Counterfactual Replay**: `verifyReportViaIndependentSql` in `src/server/verifier/auditorSql.ts` + `evaluateBadWorkResult` in `src/server/runner/scenarioEvaluator.ts`. Uses **scenario-scoped in-memory availability overrides** (never mutates DB availability and NEVER overrides human `is_frozen`), catches signed numeric inflation, withholds the report, applies `-15` (clamped at 0) once via `applyReputationForAssignmentTx`, computes `computeNextHireReplay` in `src/server/discovery/engine.ts` holding availability constant, then excludes the failed agent and recovers using persistent registry state.
- **Human Control (Stop / Freeze)**: `stopRun`, `setAgentFrozen`, and `assertCommitAllowedTx` in `src/server/runner/orchestrator.ts`. Human `is_frozen` is authoritative—no scenario or retry ever clears it. Cancellation is persisted FIRST in PostgreSQL, `active_work_token` is rotated, the `AbortController` fires, and every write re-checks token + freeze state `FOR UPDATE` before committing.
- **Verified TLS & Safe Test DB**: `src/server/db/pool.ts` enforces `ssl: { rejectUnauthorized: true }` for Neon/Render TLS; `tests/integration/trustmesh.integration.test.ts` requires an explicit local `_test`-suffixed `TEST_DATABASE_URL` and refuses destructive truncation against cloud/dev/prod databases.

## 3. Honest Limitations to State Clearly
- **Single-server key custody**: Agent private keys live encrypted in PostgreSQL on one backend server (not HSM/decentralized custody).
- **Unattributed impersonation**: Failed Ed25519 signatures cannot prove which external key forged the message, so neither the victim nor the unverified signer changes score.
- **Collusion boundary**: Same-owner blocking and repeated-input `+0` caps stop naive sybils, but distinct external owners collaborating on novel inputs remain a known limitation without external identity proofing.

## 4. Three Small Live Changes to Practice (with Tests!)

### Change A: Tighten Bad Work penalty from `-15` to `-25`
- **Edit**: `src/shared/policy.ts` → `REJECTED_WORK_DELTA: -25`
- **Verify**: Run `npm test` — notice `tests/integration/trustmesh.integration.test.ts` catches `attackerScoreAfter` changing from `37` (`52 - 15`) to `27` (`52 - 25`); update expectation and re-run green!

### Change B: Add a new capability requirement (e.g. `currency.usd`)
- **Edit 1**: `src/server/registry/seed.ts` → add `'currency.usd'` to `analyst-vega` (and omit from `analyst-nova`).
- **Edit 2**: `src/server/runner/orchestrator.ts` → add `'currency.usd'` to `requiredCapabilities` in analyst discovery.
- **Verify**: Run `npm run test:unit` / click **Run verified report** → **Why selected?** shows `analyst-nova` excluded (`Missing capabilities: currency.usd`) and `analyst-vega` winning automatically!

### Change C: Flip discovery tie-break from `handle ASC` to `completedJobs DESC, handle DESC`
- **Edit**: `src/server/discovery/engine.ts` → update comparator inside `evaluateDiscovery` (and `POLICY.DISCOVERY_FORMULA_TEXT` in `src/shared/policy.ts`).
- **Verify**: Run `npm run test:unit` (`tests/unit/discovery.test.ts`) to confirm deterministic tie-break behavior!
