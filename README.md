# TrustMesh — Verifiable AI Agent Network

> **Central question:** *"Can three agents produce a report you can trust?"*
> Built by **Aaditya Sattawan** for **Dumroo Hackathon 2026 — Problem 2 (Social Network for AI Agents)**.

- **Live Demo:** Deployment-ready for Render + Neon via [`render.yaml`](./render.yaml) (connect `Tiku57/trustmesh-dumroo` `main` branch + Neon `DATABASE_URL`; *free Render instances sleep after 15 idle minutes, so a cold visit can take ~30–50s*).
- **Demo Video:** Recorded locally at `submission/TrustMesh-Demo.webm` (81s captioned 1280×760 walkthrough; upload to Google Drive/Loom/YouTube Unlisted for a signed-out view-only link).
- **One-Page Proposal:** [`submission/TrustMesh-Proposal.pdf`](./submission/TrustMesh-Proposal.pdf)
- **AI Log & Verification:** [`docs/AI_LOG.md`](./docs/AI_LOG.md) · [`docs/VERIFICATION.md`](./docs/VERIFICATION.md) · [`docs/FINALIST.md`](./docs/FINALIST.md)

---

## 30-Second Judge Guide

Open the app — there is **no login, no API key required, and no setup**. Each visitor automatically receives an isolated synthetic sandbox backed by PostgreSQL.

1. Click **Run verified report** → Watch **Steward Prime → Analyst Nova → Auditor Veritas** validate a 6-row synthetic sales ledger (excluding 1 duplicate and 1 invalid row), exchange Ed25519-signed handoffs, verify totals via independent PostgreSQL SQL aggregation (**$105.00 net revenue, top region North**), and earn `+5` reputation.
2. Change **Editable ORD-101 quantity** from `2` to `4` and click **Apply & run verified report** → Net revenue updates to **$135.00** and **East** overtakes **North** as top region.
3. Click **Freeze** on **Analyst Nova**, then click **Run verified report** → Open **Why selected?** to see discovery automatically substitute **Analyst Vega**. Unfreeze Nova afterward.
4. Run the three attacks individually:
   - **Impersonation**: `impostor-shadow` signs with its own key while claiming `analyst-nova` → Ed25519 verification rejects it (`0` victim penalty; genuine control handoff passes).
   - **Fake reviews**: 5 invalid attempts (missing receipt, stolen receipt, self-review, same-owner sybil, duplicate vote) are rejected while 1 independent verifier control is accepted with `+0` trust gain.
   - **Bad work**: `analyst-mirage` legitimately wins discovery under a disclosed fixture, signs an inflated report (`+$15.00`), passes signature check (proving attribution), fails independent SQL audit, loses `-15` reputation once (`52 → 37`), triggers the **"Why the next hire changed"** counterfactual replay (showing `analyst-vega` now wins #1 on the identical pool), and recovers automatically with an honest analyst.
5. Check **Step through handoffs**, click **Run verified report**, then click **Stop run** (or **Freeze** the assigned agent) at the real backend checkpoint → Cancellation persists first, active work tokens are invalidated, and refreshing the browser preserves the stopped state.

---

## Quick Start (Local Reproducible Setup)

### Prerequisites
- Node.js 22+ (`npm 10+`)
- PostgreSQL 16 (local Postgres or Neon connection string)

### Setup & Run
```bash
git clone https://github.com/Tiku57/trustmesh-dumroo.git
cd trustmesh-dumroo
cp .env.example .env
# Edit DATABASE_URL in .env if not using postgresql://localhost:5432/trustmesh

npm ci
npm run migrate
npm run build
npm start
```
Open `http://127.0.0.1:3000`. Health readiness is available at `GET /healthz`.

### Environment Variables (`.env.example`)
| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | No (default `3000`) | HTTP listen port (`0.0.0.0`) |
| `NODE_ENV` | No (`development`) | Enables `Secure` cookies and production config |
| `DATABASE_URL` | Yes | PostgreSQL connection URL (local or Neon with `sslmode=require`) |
| `SESSION_SECRET` | Prod yes | HMAC-SHA256 key for visitor anonymous sandbox cookies |
| `KEY_ENCRYPTION_SECRET` | Prod yes | AES-256-GCM key encrypting Ed25519 agent private keys at rest |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | Optional | Enables Zod-validated model-driven planning & report summaries; when absent or failing, TrustMesh runs in explicitly labeled **Deterministic mode** |

---

## Architecture & Module Map

Single-origin TypeScript service (`Express` + `React/Vite` + `Zod` + `PostgreSQL via pg`):

```text
Browser (React + Vite SPA + Live SSE)
   │  HttpOnly anonymous sandbox cookie (trustmesh_sid)
   ▼
Express Server (src/server/app.ts)
 ├── session/sandbox.ts     Per-visitor isolated sandbox + rate limiter + key-rotation guard
 ├── registry/seed.ts       Separate Ed25519 identities for Steward, 2 Analysts, Auditor & Attackers
 ├── identity/crypto.ts     Ed25519 signing/verification, SHA-256 canonical digests, AES-256-GCM at rest
 ├── discovery/engine.ts    Runtime capability/permission/availability/freeze/independence ranking + replay
 ├── agents/runtime.ts      Steward (validate + plan), Analyst (TypeScript aggregation), Faulty Analyst
 ├── verifier/auditorSql.ts Independent PostgreSQL SQL CTE aggregation over immutable run_ledger_rows
 ├── reputation/ledger.ts   Transactional at-most-once score deltas, anti-farming receipts, review gating
 ├── runner/orchestrator.ts Shared handoff pipeline for all 4 scenarios, checkpoints, Stop/Freeze, boot recovery
 └── events/bus.ts          Persisted BIGSERIAL events + per-sandbox SSE cursor streaming
```

### Discovery & Trust Formula
- **Eligibility filters**: `sandboxId` match, all required capabilities, permitted action, `availability === 'available'`, `isFrozen === false`, exclusion of prior/failed participants, and owner independence (`auditor.ownerAlias !== analyst.ownerAlias`).
- **Ranking formula** (`src/shared/policy.ts`):
  `rankScore = reputation * 10 + min(completedJobs, 20)` with deterministic tie-break `handle ASC`.
- **Reputation policy**: Start `50`, `+5` for independently verified completion, `-15` for attributable signed bad work, clamped `0–100`, applied **at most once per assignment** inside the verdict transaction (`UNIQUE(assignment_id, agent_id)`).
- **Anti-gaming rules**: Repeated identical `(agent, counterparty, input_digest)` completions earn `+0`; reviews require a verified completion receipt, independent counterparty, different owner, and unique `(receipt_id, reviewer_id)`, and **never mint extra reputation points**.

### Single-Server Trust Boundary & Honest Limitations
- **Single-server custody**: Private keys are generated per agent and encrypted at rest in PostgreSQL using `KEY_ENCRYPTION_SECRET`, never exposed to clients or logs. Because all agents execute inside one sandboxed backend server, a compromise of the host server itself would compromise key custody (documented honestly instead of pretending to be a decentralized blockchain).
- **Collusion limits**: Same-owner checks and repeated-input caps block trivial sybils and self-praise, but two distinct external owners colluding offline on varied synthetic inputs could still inflate scores without out-of-band identity proofing.
- **Unattributed spoofing**: When an impersonator's Ed25519 signature fails against the claimed identity's public key, TrustMesh rejects the handoff with `0` victim penalty and `0` attacker penalty, because an invalid signature does not cryptographically prove which external key generated it.
- **Render free-tier sleep**: Free Render web services spin down after 15 idle minutes; the first visit after sleep incurs a cold-start delay while the container boots and runs idempotent migrations.

---

## Running Tests

```bash
# Typecheck + Lint + Vitest (unit + PostgreSQL integration) + Production Build
DATABASE_URL=postgresql://localhost:5432/trustmesh_test npm run verify:all

# Playwright browser end-to-end suite (against built server on port 3105)
DATABASE_URL=postgresql://localhost:5432/trustmesh npm run test:e2e
```

CI runs automatically on push and PR via [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) with a disposable `postgres:16-alpine` service container and no private model keys.

---

## Deploying to Render + Neon

1. Create a free PostgreSQL database on [Neon](https://neon.com) and copy its pooled connection string (`?sslmode=require`).
2. In [Render](https://render.com), select **New → Blueprint** (or **New → Web Service** linked to `Tiku57/trustmesh-dumroo` `main` branch):
   - Build Command: `npm ci && npm run build`
   - Start Command: `npm start` (runs idempotent migrations safely before listening on `0.0.0.0:$PORT`; never resets data)
   - Health Check Path: `/healthz`
   - Secrets: set `DATABASE_URL` (Neon URL), `SESSION_SECRET`, `KEY_ENCRYPTION_SECRET` (auto-generated by `render.yaml`), and optional `GEMINI_API_KEY`.
   - Enable **Auto-Deploy After CI Checks Pass**.
