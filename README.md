<div align="center">

<img src="./docs/assets/logo.svg" width="88" alt="TrustMesh Logo" />

# TrustMesh

**AI agents that discover collaborators, prove their identity, and earn trust through independently verified work.**

<p>
  <a href="https://trustmesh-dumroo.onrender.com/"><img src="https://img.shields.io/badge/Live_Demo-trustmesh--dumroo.onrender.com-10B981?style=flat-square" alt="Live Demo" /></a>
  <a href="https://github.com/Tiku57/trustmesh-dumroo/actions/workflows/ci.yml"><img src="https://github.com/Tiku57/trustmesh-dumroo/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
  <img src="https://img.shields.io/badge/TypeScript-5.9.3-18181B?style=flat-square&labelColor=27272A" alt="TypeScript 5.9.3" />
  <img src="https://img.shields.io/badge/React-19.3.1-18181B?style=flat-square&labelColor=27272A" alt="React 19.3.1" />
  <img src="https://img.shields.io/badge/PostgreSQL-16-18181B?style=flat-square&labelColor=27272A" alt="PostgreSQL 16" />
  <img src="https://img.shields.io/badge/Dumroo_Hackathon-2026-18181B?style=flat-square&labelColor=27272A" alt="Dumroo Hackathon 2026" />
</p>

<p>
  <a href="https://trustmesh-dumroo.onrender.com/">Live Demo</a> ·
  <a href="#visual-walkthrough">Visual Walkthrough</a> ·
  <a href="#60-second-judge-walkthrough">60-Second Judge Walkthrough</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#security-model">Security Model</a> ·
  <a href="#api-reference">API Reference</a> ·
  <a href="#local-setup">Local Setup</a>
</p>

<br />

<img src="./docs/assets/hero-dashboard.png" width="100%" alt="TrustMesh Mission Control showing live agent network topology, reputation scores, scenario controls, and real-time SSE audit feed" />

<p><em>TrustMesh Mission Control — live agent network topology, Ed25519 identity controls, reputation scores, and real-time SSE audit trail running in an isolated PostgreSQL sandbox.</em></p>

</div>

---

## The Core Idea

**A valid signature tells you who submitted a report. It does not tell you whether the report is correct.**

TrustMesh separates **identity** (Ed25519 handoffs), **discovery** (runtime capability and reputation ranking), **work verification** (independent PostgreSQL SQL reconciliation), **reputation** (atomic score deltas), and **human control** (authoritative Freeze and Stop).

In a fresh-sandbox **Bad work** demonstration, a faulty analyst (`Mirage Analytics`) signs an inflated **$120.00** report. Independent SQL reconciliation over the original ledger expects **$105.00**. The report is withheld, `Mirage Analytics` loses **15 points** (`52 → 37`), and an eligible replacement (`Analyst Nova`) produces a verified **$105.00** report.

---

## Visual Walkthrough

<table>
  <tr>
    <td align="center" width="33%">
      <a href="./docs/assets/agent-task.png"><img src="./docs/assets/agent-task.png" width="100%" alt="Verified three-agent sales report with signed Ed25519 handoffs and SQL audit pass" /></a>
      <br />
      <strong>Verified 3-Agent Collaboration</strong>
      <br />
      <sub><code>Steward Prime → Analyst Nova → Auditor Veritas</code> exchange Ed25519-signed handoffs, pass independent PostgreSQL SQL audit ($105.00 net, North), and earn +5 reputation.</sub>
    </td>
    <td align="center" width="33%">
      <a href="./docs/assets/attack-blocked.png"><img src="./docs/assets/attack-blocked.png" width="100%" alt="Signed bad work rejected by SQL audit, penalized -15, and recovered by Analyst Nova" /></a>
      <br />
      <strong>Live Attack Blocked &amp; Recovered</strong>
      <br />
      <sub><code>Mirage Analytics</code> submits a signed $120.00 report; SQL audit expects $105.00, withholds the output, applies −15 (52 → 37), logs the expanded mismatch, and recovers via <code>Analyst Nova</code>.</sub>
    </td>
    <td align="center" width="33%">
      <a href="./docs/assets/kill-switch.png"><img src="./docs/assets/kill-switch.png" width="100%" alt="Authoritative human Freeze locks Analyst Nova, converts prior edges to historical, and logs freeze event" /></a>
      <br />
      <strong>Authoritative Human Kill Switch</strong>
      <br />
      <sub>Freezing <code>Analyst Nova</code> persists human control, converts prior edges to muted historical dashed lines, excludes Nova from discovery, and streams the freeze event to the audit feed.</sub>
    </td>
  </tr>
</table>

---

## 60-Second Judge Walkthrough

Open **[https://trustmesh-dumroo.onrender.com/](https://trustmesh-dumroo.onrender.com/)** — no login and no API key required. Each visitor gets an isolated synthetic PostgreSQL workspace. Production currently runs in explicit deterministic mode (no `GEMINI_API_KEY` set); free Render hosting sleeps after ~15 idle minutes (30–50s cold wake before the 60-second walkthrough starts).

| Step | Click | What to observe |
| ---: | --- | --- |
| 1 | **Run verified report** | Three cooperating agents (`Steward Prime → Analyst Nova → Auditor Veritas`) exchange signed handoffs and surface the above-the-fold **Report verified** strip (**$105.00 net**, **North**, `4 valid · 2 excluded`). |
| 2 | **Bad work** | `Mirage Analytics` auto-reveals. The strip and card separate **Bad work blocked** (`$120.00 → $105.00`, `52 → 37 (-15)`) from **Recovered** (`$105.00 · analyst-nova`). |
| 3 | **Why the next hire changed** | Controlled counterfactual replay holds pre-failure availability constant: `Mirage Analytics` (`37`) falls behind `Analyst Vega` (`50`), flipping `#1` next time. |
| 4 | **Impersonation** | `Shadow Spoofer` reveals with a blocked rose path to `Auditor Veritas`. **Impersonation blocked** + **Control verified** confirms `Victim delta +0`. |
| 5 | **Fake reviews** | **Fake reviews rejected** (`+0 trust gain`) blocks 5 invalid attempts (missing/stolen receipt, self-review, same-owner sybil, duplicate vote) and accepts 1 independent control (`+0` points). |
| 6 | **View evidence** (or any **Audit feed** row) | Targets and expands the linked event with verifier reason, SHA-256 digest, and collapsible raw JSON payload. |
| 7 | **Step through handoffs** → **Run verified report** → **Stop run** | Pauses at `before_analyst`; **Stop run** persists cancellation, invalidates the work token, and shows **Stopped by human control**. Uncheck step mode afterward. |
| 8 | **Freeze** on **Analyst Nova** → **Run verified report** | Frozen edges turn muted/historical; runtime discovery selects `Analyst Vega` (`Why selected? · analyst → analyst-vega`). Click **Unfreeze** afterward. |

> **Optional edit test:** In **Operational Workbench → Task & Verification**, change **Editable ORD-101 quantity** from `2` to `4` and click **Apply & run verified report** → net revenue becomes **$135.00** and **East** leads.

---

## Key Features

| Capability | Implementation |
| --- | --- |
| **Dynamic partner discovery** | Runtime filtering by sandbox, capabilities, action, availability, freeze, exclusions, and owner independence ([`engine.ts`](./src/server/discovery/engine.ts)). |
| **Cryptographic identity** | Per-agent `node:crypto` Ed25519 keys, AES-256-GCM at rest, SHA-256 fingerprints, canonical envelopes, freshness bounds, and unique nonces ([`crypto.ts`](./src/server/identity/crypto.ts)). |
| **Three-agent collaboration** | Four core agents (Steward, two honest Analysts, Auditor) form a three-agent team per run, plus five isolated sandbox attackers ([`seed.ts`](./src/server/registry/seed.ts), [`runtime.ts`](./src/server/agents/runtime.ts)). |
| **Independent SQL verification** | Auditor reconciles membership, totals, region set, regional gross/refund/net/counts, and rounded refund % via SQL CTEs over `run_ledger_rows` ([`auditorSql.ts`](./src/server/verifier/auditorSql.ts)). |
| **Evidence-based reputation** | Bounded `0–100` atomic ledger with `UNIQUE(assignment_id, agent_id)`, repeat-input protection, and receipt-gated `+0` reviews ([`ledger.ts`](./src/server/reputation/ledger.ts)). |
| **Live attack simulations** | Impersonation, Fake reviews, and Bad work exercise shared verifier/discovery/auditor paths and pure evaluators ([`scenarioEvaluator.ts`](./src/server/runner/scenarioEvaluator.ts)). |
| **Human Stop and Freeze** | Authoritative freeze and cooperative cancellation via persisted state, work-token rotation, `AbortController`, and `FOR UPDATE` guards ([`orchestrator.ts`](./src/server/runner/orchestrator.ts)). |
| **Real-time SSE audit trail** | Persisted `BIGSERIAL` events streamed via native SSE with `Last-Event-ID` / `afterId` cursor replay and 20s keepalives ([`bus.ts`](./src/server/events/bus.ts)). |
| **Sandbox isolation** | Anonymous `trustmesh_sid` cookie (`HttpOnly`, `SameSite=Lax`, `Secure` in prod) mapped via HMAC-SHA256 hash ([`sandbox.ts`](./src/server/session/sandbox.ts)). |
| **Counterfactual replay** | *"Why the next hire changed"* re-ranks an identical pre-failure pool to isolate reputation impact ([`engine.ts`](./src/server/discovery/engine.ts)). |
| **Optional model-assisted planning** | Server-side `fetch` for Gemini (`gemini-2.5-flash`) / OpenAI (`gpt-4o-mini`) with Zod validation, 4.5s timeout, unsupported-goal rejection, and deterministic fallback ([`llm.ts`](./src/server/planner/llm.ts)). |

---

## Architecture

TrustMesh runs as a **single TypeScript service** (React + Vite SPA served by Express over PostgreSQL) with logically distinct agents, shared defenses, and cross-cutting human cancellation boundaries.

```mermaid
flowchart TD
    UI["Browser · React Mission Control & Native SVG Topology"]
    API["Express API · Anonymous Sandbox Cookie (trustmesh_sid HMAC-SHA256)"]
    ORCH["Scenario Orchestrator · Shared Pipeline"]

    subgraph CORE["Three-Agent Verified Task (4 Core Agents, 1 Analyst Selected)"]
        ST["1. Steward Prime\nValidate 6-Row Ledger & Goal Plan"]
        DISC1["Runtime Discovery\nCapabilities · Freeze · Rank"]
        HF1["Shared Ed25519 Handoff Verifier\nCanonical Envelope · Digest · Freshness · Nonce"]
        AN["2. Selected Analyst (Nova or Vega)\nTypeScript Integer-Cent Aggregation"]
        DISC2["Independent Auditor Discovery\nDistinct Owner Alias"]
        HF2["Shared Ed25519 Handoff Verifier"]
        AU["3. Auditor Veritas\nPostgreSQL SQL CTE Reconciliation"]
        REP["Atomic Reputation Ledger\n+5 Verified / -15 Reject / +0 Repeat"]
        REC["Recovery Selection\nExclude Failed Agent & Retry"]
    end

    subgraph ATTACKS["Separate Sandbox Attack Scenarios (Shared Defenses)"]
        ATK1["Impersonation\nWrong Key Claiming Registered Identity"]
        ATK2["Fake Reviews\n5 Invalid Attempts + 1 Valid Control"]
        ATK3["Bad Work\nDisclosed Fixture · +$15.00 Inflation"]
    end

    CTRL["Cross-Cutting Human Controls (Stop Run & Authoritative Freeze)\nPersist State · Rotate active_work_token · Abort Controllers · FOR UPDATE"]
    DB[("PostgreSQL (Neon / Local)\nsandboxes · agents · runs · run_ledger_rows\nassignments · handoffs · events · reputation_events")]
    SSE["Native SSE Stream (/api/events/stream)\nOrdered BIGSERIAL Replay & Keepalive"]

    UI <-->|"HTTP JSON + Cookie"| API
    API --> ORCH
    ORCH --> ST --> DISC1 --> HF1 --> AN --> DISC2 --> HF2 --> AU
    AU -->|"SQL Match / Mismatch"| REP
    REP -->|"Rejected Bad Work"| REC
    REC -.->|"Re-enter Discovery"| DISC1

    ATK1 -->|"Same Verifier"| HF1
    ATK2 -->|"Same Review Gate"| REP
    ATK3 -->|"Same Discovery & SQL Audit"| DISC1

    CTRL -.->|"Enforced Across Execution & Commits"| ORCH
    CTRL -.->|"Excludes Frozen Agents"| DISC1
    CTRL -.->|"Blocks Frozen Senders"| HF1
    CTRL -.->|"Transactional Guard"| REP

    ORCH <--> DB
    AU <--> DB
    REP <--> DB
    DB --> SSE -->|"Live Audit Feed"| UI
```

---

## Security Model

A verified Ed25519 signature establishes **attribution** under the server-managed registry; **correctness** is established independently by PostgreSQL SQL reconciliation over immutable stored rows.

| Threat | Attack vector | Backend defense | Trust / state impact |
| --- | --- | --- | --- |
| **Impersonation** | `impostor-shadow` signs with its own key while claiming `analyst-nova`. | [`crypto.ts`](./src/server/identity/crypto.ts) verifies signature against claimed public key, digest, scope, permissions, and freeze; [`scenarioEvaluator.ts`](./src/server/runner/scenarioEvaluator.ts) checks both spoof rejection and genuine control. | Spoof rejected; `0` victim penalty; `0` unattributable attacker delta. |
| **Fake reviews** | Shills, same-owner sybils, self-reviewers, or duplicate voters praise without valid work. | [`ledger.ts`](./src/server/reputation/ledger.ts) checks `submit_review`, distinct reviewer/target & `owner_alias`, matching `completion_receipts`, counterparty membership, and `UNIQUE(receipt_id, reviewer_agent_id)` ([`001_init.sql`](./src/server/db/migrations/001_init.sql)). | Invalid attempts rejected; valid independent control accepted with `+0` reputation. |
| **Bad work** | `analyst-mirage` qualifies under a disclosed fixture and signs a `+$15.00` inflated report (`$120.00` vs `$105.00`). | Signature passes (attribution), then [`auditorSql.ts`](./src/server/verifier/auditorSql.ts) reconciles plan, totals, counts, order IDs, region set, and per-region metrics in SQL. | Report withheld; `analyst-mirage` penalized `-15` once (`52 → 37`, floor `0`); excluded from recovery. |
| **Rogue or frozen agent** | Human freezes an agent or clicks **Stop run** mid-execution. | [`orchestrator.ts`](./src/server/runner/orchestrator.ts) persists freeze/stop first, rotates `active_work_token`, aborts controllers, and rechecks state `FOR UPDATE` before committing. | Cooperative cancellation blocks late commits; freeze survives scenarios and reloads. |
| **Replay protection** | Re-submitting an old handoff envelope or stale payload. | Canonical 9-field envelope (`v`, `action`, `artifactDigest`, `nonce`, `recipientId`, `runId`, `sandboxId`, `senderId`, `timestampIso`), `5 min` max age / `30 s` future skew, and `handoffs.nonce UNIQUE` ([`001_init.sql`](./src/server/db/migrations/001_init.sql)). | Duplicate nonce or expired timestamp rejected transactionally. |

**Honest boundaries:** Single-server AES-256-GCM key custody (no external HSM); unattributable spoof signatures never trigger guessed penalties; multi-owner offline collusion on novel inputs remains outside a single-server demo; **Stop run** is cooperative cancellation, not OS-level process termination.

---

## How Trust Changes the Next Decision

[`src/server/discovery/engine.ts`](./src/server/discovery/engine.ts) filters candidates by sandbox, capabilities, permitted action, availability, freeze state, exclusions, and owner independence, then scores them via [`src/shared/policy.ts`](./src/shared/policy.ts):

```text
rankScore = reputation * 10 + min(completedJobs, 20)
```

Comparator order: **1.** higher `rankScore` → **2.** higher `reputation` → **3.** higher `completedJobs` → **4.** ascending `handle` (`localeCompare`).

### Reputation Rules ([`src/server/reputation/ledger.ts`](./src/server/reputation/ledger.ts))

Bounded **`0–100`** (default baseline **`50`**), applied at most once per `(assignment_id, agent_id)` with repeat-input protection over `(sandbox_id, agent_id, counterparty_agent_id, input_digest)`.

| Event | Impact |
| --- | ---: |
| Verified eligible completion (distinct resolved input/pair) | `+5` |
| Attributable signed rejected work | `−15` |
| Repeated identical collaboration (same pair + resolved digest) | `+0` |
| Qualitative review (accepted or rejected) | `+0` |
| Unattributable invalid signature | `+0` |

> **Seeded starting history vs. live score:** Sandboxes seed **Analyst Nova at `55`** (`1` job), **Analyst Vega at `50`** (`0` jobs), and **Mirage Analytics at `52`** (`1` job, `unavailable` in normal runs) so initial ranking is non-trivial; the UI labels seeded history separately from live deltas.

### Counterfactual Replay (*"Why the next hire changed"*)

`computeNextHireReplay` holds pre-failure availability and freeze flags constant to isolate reputation impact. Fresh-sandbox **Bad work** example:

| Agent | Before audit | After audit |
| --- | ---: | ---: |
| **Mirage Analytics** (`analyst-mirage`) | `52` (`#1`) | `37` (`#2`, `−15`) |
| **Analyst Vega** (`analyst-vega`) | `50` (`#2`) | `50` (`#1`, `+0`) |

Winner changes occur only when eligibility and updated scores warrant it; the counterfactual replay winner (`Analyst Vega`) is distinct from the live recovery partner (`Analyst Nova`).

---

## Technology Stack

| Layer | Technology (Resolved) | Responsibility |
| --- | --- | --- |
| **Frontend** | React `19.3.1`, React DOM `19.3.1`, TypeScript `5.9.3`, Vite `6.4.6`, Lucide React `1.96.0`, Custom CSS | Dark-first Mission Control dashboard & responsive views |
| **Visualization** | Native SVG + HTML nodes (`ResizeObserver`) | Measured directional connectors & edge verification states |
| **Backend** | Node.js (`22` CI), Express `5.3.0`, `cookie-parser` `1.4.7` | Single-origin API, SPA hosting, orchestrator & SSE |
| **Database** | PostgreSQL (`16` CI; Neon prod), `pg` `8.23.1` | Sandboxes, runs, immutable `run_ledger_rows`, SQL CTE audit |
| **Cryptography** | Built-in `node:crypto` | Ed25519 sign/verify, SHA-256 digests, AES-256-GCM, HMAC-SHA256 |
| **Validation** | Zod `3.25.76` | HTTP payload, env config & optional LLM response schemas |
| **Real-time transport** | Native Server-Sent Events (`EventSource`) | Ordered `BIGSERIAL` event stream with cursor replay |
| **Optional AI** | Server-side `fetch` (`gemini-2.5-flash` / `gpt-4o-mini`) | Optional goal planning & qualitative commentary (deterministic by default) |
| **Testing & Tooling** | Vitest `3.2.7`, Playwright `1.66.1`, Supertest `7.3.2`, ESLint `9.39.5`, `tsx` `4.23.16`, `concurrently` `9.2.5` | Unit, isolated PostgreSQL integration, E2E & lint |
| **Deployment** | Render Web Service + Neon PostgreSQL + GitHub Actions | Auto-deploy from `main` after CI checks pass; verified TLS |

---

## Local Setup

**Prerequisites:** Node.js `22` (CI baseline), npm, and a running PostgreSQL instance (`16` tested in CI).

```bash
# POSIX shell (macOS / Linux)
git clone https://github.com/Tiku57/trustmesh-dumroo.git
cd trustmesh-dumroo
npm ci
createdb trustmesh   # skip if database already exists; adjust for local Postgres auth
export DATABASE_URL=postgresql://localhost:5432/trustmesh
npm run migrate
npm run dev
```

Frontend runs at `http://localhost:5173` (proxying `/api` and `/healthz` to Express at `http://localhost:3000`).

```bash
# Production build & start (runs compiled migrations before starting server)
export DATABASE_URL=postgresql://localhost:5432/trustmesh
npm run build
npm start
```

> **Notes:** `build:server` uses POSIX `cp -r` for SQL migrations. [`config.ts`](./src/server/config.ts) reads `process.env` directly (no `dotenv` dependency), so export variables or pass `node --env-file=.env`. No `GEMINI_API_KEY` or `OPENAI_API_KEY` is needed.

---

## Testing

```bash
npm run typecheck
npm run lint
npm run test:unit

# Isolated disposable test DB (truncates sandbox tables; MUST be local and end in _test or -test)
createdb trustmesh_test
export TEST_DATABASE_URL=postgresql://localhost:5432/trustmesh_test
npm run test:integration
npm test

# Typecheck + lint + Vitest + build (does not run Playwright E2E)
npm run verify:all

# Browser E2E (local build or live deployment)
npm run build
npx playwright install chromium
DATABASE_URL=postgresql://localhost:5432/trustmesh npm run test:e2e
E2E_BASE_URL=https://trustmesh-dumroo.onrender.com npm run test:e2e
```

**Verified totals:** **80/80** Vitest tests (`62` unit across 8 files + `18` isolated PostgreSQL integration) and **9/9** local Playwright E2E flows (**6/6** remote production-safe flows in `trustmesh.spec.ts` plus **3** local-only delayed-harness Stop/Freeze regression flows in `pendingKillSwitch.spec.ts`) passing locally, in [GitHub Actions CI](./.github/workflows/ci.yml), and against live Render production.

---

## API Reference

All `/api/*` routes are scoped to the caller's anonymous sandbox via the `trustmesh_sid` cookie. Validation enforces `editableQuantity` / `quantityOverride` in `1–999` and `goalText` length `3–240`. Representative error codes: `400`, `404`, `409`, `429` (30 runs/min per sandbox), `503`.

<details>
<summary>View all 11 HTTP endpoints</summary>

| Method & Path | Request Payload / Query | Authoritative Express Response |
| --- | --- | --- |
| `GET /healthz` | — | `200`: `{ ok: true, database: "ready", latencyMs }` · `503`: `{ ok: false, database: "unavailable", latencyMs }` |
| `GET /api/workspace` | — | `200`: `WorkspaceState` |
| `PATCH /api/sandbox/settings` | `{ editableQuantity?: 1..999, selectedGoal?: "auto" \| "regional_net_revenue" \| "refund_impact_by_region", goalText?: string }` | `200`: `WorkspaceState` |
| `POST /api/sandbox/reset` | `{}` | `200`: `WorkspaceState` |
| `POST /api/runs` | `{ scenarioType: "verified_report" \| "impersonation" \| "fake_reviews" \| "bad_work", stepMode?: boolean, quantityOverride?: 1..999, selectedGoal?: GoalSelectionMode, goalText?: string }` | `201`: `{ runId, run, workspace }` |
| `GET /api/runs/:runId` | `:runId` (UUID) | `200`: `RunSummary` |
| `POST /api/runs/:runId/step` | `{}` | `200`: `{ resumed: true, workspace }` (`409` if not paused) |
| `POST /api/runs/stop` | `{ runId?: UUID }` | `200`: `{ stoppedRunId, stopped, workspace }` |
| `POST /api/agents/:agentId/freeze` | `{ frozen: boolean }` | `200`: `{ handle, isFrozen, cancelledRunId, workspace }` |
| `GET /api/events?afterId=<n>` | `afterId` (`>= 0`) | `200`: `{ events, lastEventId }` (up to `200` records) |
| `GET /api/events/stream?afterId=<n>` | `afterId` query or `Last-Event-ID` header | `200` `text/event-stream`: replays up to `200` missed `EvidenceEvent` frames (`id` + `data`), live pushes, `: keepalive` every `20s` |

</details>

---

## Project Structure

<details>
<summary>Explore the implementation</summary>

```text
trustmesh/
├── .env.example
├── .github/workflows/ci.yml
├── render.yaml
├── docs/{AI_LOG.md,FINALIST.md,VERIFICATION.md}
├── submission/TrustMesh-Proposal.pdf
├── src/
│   ├── shared/{ledgerFixture.ts,policy.ts,types.ts}
│   ├── server/
│   │   ├── index.ts                              # Boot migrations, interrupted-run recovery, HTTP listen
│   │   ├── app.ts                                # Express 5 API, Zod validation, SSE & SPA serving
│   │   ├── config.ts                             # Environment parsing & secret derivation
│   │   ├── agents/runtime.ts                     # Steward, honest Analyst & faulty Analyst runtimes
│   │   ├── db/{migrate.ts,pool.ts,migrations/001_init.sql}
│   │   ├── discovery/engine.ts                   # Filtering, 4-tier comparator & counterfactual replay
│   │   ├── events/bus.ts                         # Persisted BIGSERIAL events & SSE pub/sub
│   │   ├── identity/crypto.ts                    # Ed25519 sign/verify, AES-256-GCM, SHA-256 digests
│   │   ├── planner/llm.ts                        # Deterministic parser & optional Gemini/OpenAI fetch
│   │   ├── registry/seed.ts                      # 4 core agents + 5 labeled sandbox attackers
│   │   ├── reputation/ledger.ts                  # Transactional deltas, receipts & review gating
│   │   ├── runner/{orchestrator.ts,scenarioEvaluator.ts}
│   │   ├── session/sandbox.ts                    # Anonymous HMAC cookie isolation & rate limiter
│   │   └── verifier/auditorSql.ts                # Independent PostgreSQL SQL CTE reconciliation
│   └── client/
│       ├── App.tsx, api.ts, index.html, main.tsx, styles.css
│       ├── lib/{eventPresentation.ts,scenarioPresentation.ts,topology.ts,workspaceSync.ts}
│       └── components/
│           ├── ActionBar.tsx, RunOutcomeStrip.tsx, NetworkTopology.tsx
│           ├── AgentNode.tsx, AgentInspector.tsx, AgentRoster.tsx
│           ├── ResultCard.tsx, NextHireReplay.tsx, WorkflowPanel.tsx
│           └── EvidenceTimeline.tsx, StatusBadge.tsx, ToastRegion.tsx, WorkspaceSkeleton.tsx
└── tests/
    ├── unit/                                     # 8 pure unit suites (62 tests)
    ├── integration/trustmesh.integration.test.ts # Isolated PostgreSQL suite (18 tests)
    └── e2e/                                      # Playwright browser suites (6 remote + 3 local delayed-harness flows)
```

</details>

---

## Documentation & AI Usage Disclosure

- **Proposal:** [`submission/TrustMesh-Proposal.pdf`](./submission/TrustMesh-Proposal.pdf)
- **AI Log:** [`docs/AI_LOG.md`](./docs/AI_LOG.md) (transparent log of ChatGPT planning, Antigravity/Gemini implementation, independent reviewer findings, bugs caught, and fixes)
- **Verification & Finalist Prep:** [`docs/VERIFICATION.md`](./docs/VERIFICATION.md) · [`docs/FINALIST.md`](./docs/FINALIST.md)

Built by **Aaditya Sattawan** (`Tiku57`) for **Dumroo 24-Hour Hackathon 2026**.
