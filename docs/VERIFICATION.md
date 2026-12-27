# TrustMesh Verification Report

- **Date / Time (IST):** 2026-12-27 23:00 IST
- **Local Environment:** macOS arm64 · Node `v26.15.1` · npm `11.3.0` · PostgreSQL `16.16` · Google Chrome + Playwright `1.53`
- **Production Environment:** Render Free Web Service (`trustmesh-dumroo`, Singapore) + Neon Free PostgreSQL 18 (`ap-southeast-1`, Singapore, verified TLS `rejectUnauthorized: true`, connection pooling ON)
- **Live Public URL:** `https://trustmesh-dumroo.onrender.com`
- **Public GitHub Repo:** `https://github.com/Tiku57/trustmesh-dumroo` (`HTTP 200` signed out)
- **Stable Checkpoint Tag:** `checkpoint-v1-verified` (`28ca91557bff17f3bdfe40e9e7bc5d09d5b4e538`)
- **Production AI Mode:** `Deterministic fallback mode (no server LLM API key configured)` (Gemini default model `gemini-2.5-flash` verified against `ai.google.dev` with `x-goog-api-key` header, `maxOutputTokens: 256`, and `thinkingConfig: { thinkingBudget: 0 }`)

## Automated Test Results

| Suite | Target | Result |
| --- | --- | --- |
| `npm run typecheck` | Client + Server TypeScript | **PASS** (0 errors) |
| `npm run lint` | ESLint across `src/` & `tests/` | **PASS** (0 errors, 0 warnings) |
| `npm run test:unit` | `identity`, `discovery`, `ledger`, `scenarioEvaluator`, `planner`, `auditorReconcile` | **PASS** (47 / 47 passed across 6 files) |
| `npm run test:integration` | Isolated local `TEST_DATABASE_URL` (`trustmesh_test`) | **PASS** (18 / 18 passed in 1 file) |
| `npm run build` | Vite client + TypeScript server | **PASS** |
| `npm run test:e2e` (local) | Built production server (`127.0.0.1:3105`) | **PASS** (3 / 3 passed in 3.9s) |
| `E2E_BASE_URL=https://trustmesh-dumroo.onrender.com npm run test:e2e` | Live Render + Neon HTTPS deployment | **PASS** (verified against live deployment) |

## Live Production Verification (`https://trustmesh-dumroo.onrender.com`)

| Production Check | Result | Observed Evidence |
| --- | --- | --- |
| Opens without login & zero missing env errors | **PASS** | Warm load `1088 ms`; HTTP 200; `0` console errors, `0` uncaught page errors. |
| `/healthz` DB readiness (verified TLS to Neon) | **PASS** | `{"ok":true,"database":"ready","latencyMs":2}` (`HTTP 200`, `0.51s` end-to-end RTT). |
| All 9 agent profiles loaded (4 core + 5 attackers) | **PASS** | Verified 9 `[data-testid^="agent-card-"]` cards in live DOM. |
| Three-agent report + quantity edit (`$105 → $135`) | **PASS** | Default verified `$105.00` (`North`); editing `ORD-101` `2 → 4` verified `$135.00` (`East`). |
| Dynamic Freeze substitution (`Nova → Vega`) | **PASS** | Freezing Analyst Nova caused `Why selected? · analyst → analyst-vega` to win. |
| Impersonation defense | **PASS** | Genuine control passed; spoof rejected with `(+0)` victim penalty. |
| Fake reviews defense | **PASS** | `5 rejected, 1 valid control accepted (+0 trust gain)`. |
| Bad work detection, penalty, replay & recovery | **PASS** | Caught `$120` vs `$105`, penalized `52 → 37 (-15)`, replay flipped `#1` to `analyst-vega`, recovery published `$105.00`. |
| Authoritative human Freeze survival (P0.3) | **PASS** | Freezing `Mirage Analytics` blocked `Bad work` (`prerequisite not met`) and survived page reload (`Unfreeze Mirage Analytics` stayed visible). |
| Step-through Stop + reload persistence | **PASS** | Paused at checkpoint, clicked `Stop run`, reloaded page — persisted stopped result card remained visible. |
| Simultaneous browser session isolation | **PASS** | Two independent Playwright contexts on Render stayed 100% isolated. |
| Live SSE delivery in production | **PASS** | `Live SSE` badge visible; 19 committed events streamed live without disconnect. |
| Repeated execution consistency & anti-farming | **PASS** | Running `Run verified report` twice kept Analyst Nova at `Rep 60` (`+0` on identical repeat). |
| Mobile viewport (`390×844`) | **PASS** | Zero horizontal overflow (`scrollWidth <= innerWidth + 2`). |
| Initial build/deploy & cold start behavior | **MEASURED** | Render build + migration + boot succeeded in `29.1s`; local cold boot `190 ms`. Free Render services sleep after 15 idle minutes (~30–50s cold wake expected after idle sleep). |

## Isolated Negative-Path & Audit Regression Tests (Local `TEST_DATABASE_URL`)

- **P0.1 Impersonation integrity:** Unit tests cover passed defense, `DEFENSE FAILED` (accepted spoof or victim delta), and `inconclusive` (control failed); integration test verifies freezing victim yields `inconclusive`.
- **P0.2 Fake reviews integrity:** Integration test verifies freezing `analyst-nova` targets `analyst-vega`'s real receipt; freezing both honest analysts yields honest `prerequisite failed`.
- **P0.3 Authoritative freeze + P1.1 Scenario-scoped availability:** Integration test verifies freezing `analyst-mirage` is never undone by `Bad work` and persistent `analyst-vega` DB availability (`unavailable`) is never overwritten.
- **P0.4 Bad work detection proof:** Unit + integration tests verify `DEFENSE FAILED` if unrejected, floor-clamped penalty reporting (`10 → 0 (-10, clamped at floor 0)`), partial outcome when recovery analysts are frozen, and `incomplete` (without fake `$0.00`) when auditor is frozen.
- **P0.5 Safe test DB isolation:** Integration suite refuses to run without local `_test`-suffixed `TEST_DATABASE_URL` and blocks cloud hosts (`neon.tech`, `render.com`, etc.).
- **Cooperative Stop + late dependency:** Pending `PlannerTransport` resolved *after* `stopRun` commits `0` reports, `0` handoffs, `0` score changes.
- **P1.1 & P1.2 Planning precision, resolved digest & Gemini readiness:** Fixed independently reproduced planner bugs where generic `region` matched population/profit-margin questions and imperative `"Return net sales by region"` matched refunds. Unit (23 tests in `planner.test.ts`) + integration tests verify population, profit margins, customer demographics, inventory levels, employee performance, ambiguous region phrasing, regional net sales, `"Return net sales by region"`, regional refund totals, highest regional refund rate, and highest regional net revenue — ensuring unsupported requests produce zero reports and zero reputation rewards.
- **P1.3 Complete independent SQL reconciliation:** Unit + integration tests verify `auditorSql.ts` reconciles metric plan, totals, row counts, exact valid/excluded order IDs, exact region set (catching missing/extra/duplicate regions), regional gross/refund/net/order counts, and SQL `ROUND()` refund percentages.
- **P1.4 Unverified AI narrative prevention:** Unit + integration tests verify financial summaries always render deterministically from SQL-reconciled metrics, while contradictory or invented model commentary (`$999.00`, wrong percentage, wrong top/refund region) is discarded (`rejected_fallback`) and valid commentary is displayed separately as unverified qualitative text.
- **Model failure fallback & boot recovery:** Malformed LLM JSON and HTTP 429 rate limits fall back visibly to `Deterministic fallback`; simulated `running` run recovers cleanly as `interrupted`.
