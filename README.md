# TrustMesh — Verifiable AI Agent Network

> **Central question:** *"Can three agents produce a report you can trust?"*
> Built by **Aaditya Sattawan** for **Dumroo Hackathon 2026 — Problem 2 (Social Network for AI Agents)**.

- **Live Deployed App:** [https://trustmesh-dumroo.onrender.com](https://trustmesh-dumroo.onrender.com) *(no login or API key required; currently running in **Deterministic fallback mode** with no server `GEMINI_API_KEY` configured; free Render instances sleep after 15 idle minutes, so a cold wake can take ~30–50s)*
- **Health Endpoint:** [https://trustmesh-dumroo.onrender.com/healthz](https://trustmesh-dumroo.onrender.com/healthz)
- **Public Repository:** [https://github.com/Tiku57/trustmesh-dumroo](https://github.com/Tiku57/trustmesh-dumroo)
- **One-Page Proposal:** [`submission/TrustMesh-Proposal.pdf`](./submission/TrustMesh-Proposal.pdf)
- **Engineering Docs:** [`docs/AI_LOG.md`](./docs/AI_LOG.md) · [`docs/VERIFICATION.md`](./docs/VERIFICATION.md) · [`docs/FINALIST.md`](./docs/FINALIST.md)

---

## 30-Second Judge Walkthrough

Open [https://trustmesh-dumroo.onrender.com](https://trustmesh-dumroo.onrender.com). Each visitor automatically receives an isolated synthetic sandbox backed by PostgreSQL (Neon, Singapore) via an HMAC-signed `HttpOnly` cookie — no login, setup, or API key required.

1. Click **Run verified report** → **Steward Prime → Analyst Nova → Auditor Veritas** validate a 6-row synthetic sales ledger (excluding 1 duplicate and 1 invalid row), interpret the synthetic business question into a validated plan (or reject unsupported questions honestly), exchange Ed25519-signed handoffs, independently reconcile **every displayed metric** (totals, counts, valid/excluded memberships, exact region set, regional gross/refunds/net/order counts/SQL-rounded refund %, top region, highest-refund region) via PostgreSQL SQL (**$105.00 net revenue, top region North**), render the verified financial summary deterministically, and earn `+5` reputation (`+0` if repeated identically on the same resolved plan).
2. Change **Editable ORD-101 quantity** from `2` to `4` and click **Apply & run verified report** → Net revenue updates to **$135.00** and **East** overtakes **North** as top region.
3. Click **Freeze** on **Analyst Nova**, then click **Run verified report** → Open **Why selected?** to see runtime discovery automatically substitute **Analyst Vega**. Unfreeze Nova afterward.
4. Run all three live attacks individually (every scenario executes through the **exact same** handoff verifier, review validator, discovery engine, and SQL auditor — zero scenario-name branching):
   - **Impersonation**: `impostor-shadow` signs with its own key while claiming `analyst-nova` → shared Ed25519 verifier rejects it (`0` victim penalty) while a genuine control handoff passes. If the control fails or a spoof is ever accepted, the evaluator reports `inconclusive` or `DEFENSE FAILED`.
   - **Fake reviews**: Targets the **actual** verified analyst/auditor on a real completion receipt; 5 invalid attempts (missing receipt, stolen receipt, self-review, same-owner sybil, duplicate vote) are rejected while 1 independent verifier control is accepted with `+0` trust gain.
   - **Bad work**: Uses scenario-scoped in-memory availability overrides (never mutating DB availability and **never** overriding human freeze). `analyst-mirage` wins normal discovery, signs an inflated report (`+$15.00`, `$120` vs `$105`), passes signature check (proving attribution), fails independent SQL audit, loses `-15` once (`52 → 37`), runs the **"Why the next hire changed"** controlled counterfactual replay (holding pre-failure availability constant; whether the winner flips depends on candidate eligibility and updated reputation — on a fresh sandbox, Mirage `52 → 37` drops behind eligible `analyst-vega` at `50`), and recovers automatically with an honest analyst.
5. Check **Step through handoffs**, click **Run verified report**, then click **Stop run** or **Freeze** at the real backend checkpoint → Cancellation persists first in PostgreSQL, active work tokens are rotated/invalidated, and refreshing the browser preserves the stopped/frozen state.

---

## Architecture & Three-Agent Workflow

Single-origin TypeScript service (`React 19 + Vite` frontend + `Express 5 + Zod + PostgreSQL via pg` backend), hosted on **Render Web Service (Singapore)** with **Neon PostgreSQL (Singapore)** and **GitHub Actions CI**:

```text
Browser (React + Vite SPA + Live SSE)
   │  HttpOnly signed anonymous cookie (trustmesh_sid)
   ▼
Express Server (src/server/app.ts)
 ├── session/sandbox.ts          Per-visitor isolated sandbox + rate limiter + key-rotation guard
 ├── registry/seed.ts            Separate Ed25519 identities for 4 core agents & 5 labeled attackers
 ├── identity/crypto.ts          Ed25519 signing/verification, SHA-256 canonical digests, AES-256-GCM at rest
 ├── discovery/engine.ts         Runtime capability/permission/availability/freeze/independence ranking + replay
 ├── agents/runtime.ts           Steward (validate + plan), Analyst (TypeScript aggregation), Faulty Analyst
 ├── planner/llm.ts              Optional server-only Gemini/OpenAI planning with Zod + 4.5s timeout + fallback
 ├── verifier/auditorSql.ts      Independent PostgreSQL SQL CTE aggregation over immutable run_ledger_rows
 ├── reputation/ledger.ts        Transactional at-most-once score deltas, anti-farming receipts, review gating
 ├── runner/scenarioEvaluator.ts Pure, unit-tested result evaluators (no hardcoded optimistic verdicts)
 ├── runner/orchestrator.ts      Shared pipeline for all 4 scenarios, checkpoints, Stop/Freeze, boot recovery
 └── events/bus.ts               Persisted BIGSERIAL events + per-sandbox SSE cursor streaming
```

### Discovery & Reputation Methodology
- **Eligibility filters**: `sandboxId` match, all required capabilities, permitted action, `availability === 'available'`, `isFrozen === false`, exclusion of prior/failed participants, and owner independence (`auditor.ownerAlias !== analyst.ownerAlias`).
- **Ranking formula** (`src/shared/policy.ts`): `rankScore = reputation * 10 + min(completedJobs, 20)` with deterministic tie-break `handle ASC`.
- **Reputation ledger & seeded baseline**: Default starting score is `50` (clamped `0–100`). To demonstrate non-trivial runtime ranking on a fresh visit, sandbox seeding initializes **Analyst Nova at `55`** (1 seeded synthetic baseline job), **Analyst Vega at `50`** (0 jobs), and **Mirage Analytics at `52`** (1 seeded synthetic baseline job, inactive in normal runs). All subsequent reputation changes (`+5` for independently verified completion, `-15` for attributable signed bad work) are earned solely through live execution and committed atomically in the verdict transaction (`UNIQUE(assignment_id, agent_id)`).
- **Counterfactual replay ("Why the next hire changed")**: A controlled counterfactual experiment that keeps pre-failure candidate availability constant and recomputes rankings with updated reputation scores. Whether the `#1` winner actually changes depends on candidate eligibility and score deltas (it does not assume every run flips the winner).
- **Anti-gaming rules**: Repeated identical `(agent, counterparty, input_digest)` completions earn `+0`; reviews require a verified completion receipt, independent counterparty, different owner, and unique `(receipt_id, reviewer_id)`, and **never mint extra reputation points**.

### Human Controls
- **Authoritative Freeze**: Freezing an agent persists `is_frozen = TRUE`, excludes it from discovery, and cancels any active run assigned to it. No scenario, retry, or recovery handler can override a human freeze; unfreezing never resurrects cancelled work.
- **Cooperative Stop**: Persists `status = 'stopped'`, rotates `active_work_token`, aborts pending model/checkpoint controllers, and rechecks run/agent state `FOR UPDATE` before committing any output, handoff, or score.

---

## Local Setup & Environment Configuration

### Prerequisites
- Node.js 22+ (`npm 10+`)
- PostgreSQL 16+ (local instance for development and a separate `_test` database for destructive integration tests)

### Commands
```bash
git clone https://github.com/Tiku57/trustmesh-dumroo.git
cd trustmesh-dumroo
cp .env.example .env

npm ci
DATABASE_URL=postgresql://localhost:5432/trustmesh npm run migrate
npm run build
DATABASE_URL=postgresql://localhost:5432/trustmesh npm start
```
Open `http://127.0.0.1:3000`. Health readiness is served at `GET /healthz`.

### Environment Variables (`.env.example`)
| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | No (`3000`) | HTTP listen port (`0.0.0.0`) |
| `NODE_ENV` | No (`development`) | Enables `Secure` cookies and production behavior |
| `DATABASE_URL` | Yes | PostgreSQL connection URL (verified TLS enabled for Neon/Render via `rejectUnauthorized: true`) |
| `TEST_DATABASE_URL` | Tests only | Explicit local `_test`-suffixed DB URL required by destructive integration tests (refuses cloud/dev/prod DBs) |
| `SESSION_SECRET` | Prod yes | HMAC-SHA256 secret signing visitor sandbox cookies |
| `KEY_ENCRYPTION_SECRET` | Prod yes | AES-256-GCM key encrypting agent Ed25519 private keys at rest in PostgreSQL |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | Optional | Enables live server-side AI planning & narrative drafting; when omitted or failing, runs in explicit **Deterministic fallback mode** |

---

## Automated Tests

```bash
# Typecheck + Lint + 65 Vitest tests (47 unit + 18 PostgreSQL integration) + Production Build
TEST_DATABASE_URL=postgresql://localhost:5432/trustmesh_test npm run verify:all

# Playwright browser end-to-end suite (local production build)
DATABASE_URL=postgresql://localhost:5432/trustmesh npm run test:e2e

# Playwright browser smoke suite against live HTTPS deployment
E2E_BASE_URL=https://trustmesh-dumroo.onrender.com npm run test:e2e
```

CI runs automatically on push and PR via [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) using a disposable `postgres:16-alpine` service container and no private model keys. Render is configured to **Auto-Deploy After CI Checks Pass**.

---

## Honest Limitations & AI Usage Disclosure

- **Single-server key custody**: Agent Ed25519 private keys are encrypted at rest in PostgreSQL and never exposed to clients or logs, but all agents execute within one backend trust boundary (intentionally omitted blockchain/HSM complexity to keep the system explainable in a 15-minute live finalist interview).
- **Unattributed impersonation**: When a forged signature fails against the claimed agent's public key, TrustMesh rejects with `0` victim penalty and `0` attacker penalty rather than guessing attribution.
- **Multi-owner collusion**: Same-owner checks and repeated-input `+0` caps stop naive sybils, but distinct external owners collaborating offline on novel inputs remain a known limitation without external identity proofing.
- **Free-tier sleep**: Render's free Web Service spins down after 15 idle minutes (~30–50s wake latency).
- **Current production AI mode**: The live Render deployment currently operates in **Deterministic fallback mode** (no `GEMINI_API_KEY` configured on Render). Live Gemini planning (`gemini-2.5-flash`) is ready via server-side `GEMINI_API_KEY` configuration and is never claimed to have executed when running deterministically.
- **AI disclosure**: Built with ChatGPT (initial architecture/rubric planning) and Antigravity/Gemini (implementation, tests, and audit remediation). Every AI mistake, independent reviewer finding, and fix is logged transparently in [`docs/AI_LOG.md`](./docs/AI_LOG.md).
