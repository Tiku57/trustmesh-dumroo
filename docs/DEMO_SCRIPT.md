# TrustMesh Demo Video Shot List & Narration (~95 seconds)

Recorded directly from the running production build (`submission/TrustMesh-Demo.webm`, 81s, 1280×760 VP9 WebM with legible on-screen captions, zero credentials shown):

1. **0:00–0:06 · Intro (`1 / 8`)**: Opens directly into the populated TrustMesh workspace with headline *"Can three agents produce a report you can trust?"* and all action controls visible above the fold in an isolated visitor sandbox.
2. **0:06–0:13 · Agent Profiles (`2 / 8`)**: Scrolls to the Agent Identities roster showing owners, capabilities, permitted actions, Ed25519 key fingerprints, completed jobs, reputation history, Freeze buttons, and separately labeled sandbox attackers.
3. **0:13–0:25 · Verified Report & Discovery (`3 / 8`)**: Clicks **Run verified report** → Steward validates the 6-row synthetic ledger (excluding 1 duplicate and 1 invalid row), dynamically discovers **Analyst Nova** (#1) over **Analyst Vega** (#2) shown in **Why selected?**, and **Auditor Veritas** independently confirms **$105.00 net revenue (North top region)** via PostgreSQL SQL.
4. **0:25–0:35 · Edit Quantity & Rerun (`4 / 8`)**: Edits synthetic row `ORD-101` quantity from `2` to `4` and clicks **Apply & run verified report** → Verified total updates to **$135.00** and **East** overtakes **North**.
5. **0:35–0:44 · Attack 1 — Impersonation (`5 / 8`)**: Clicks **Impersonation** → `impostor-shadow` signs with its own key while claiming `analyst-nova`; shared Ed25519 verifier rejects it with `0` victim penalty while the genuine control handoff passes.
6. **0:44–0:53 · Attack 2 — Fake Reviews (`6 / 8`)**: Clicks **Fake reviews** → 5 fraudulent attempts (shill praise, stolen receipt, self-review, same-owner sybil, duplicate vote) are rejected while 1 valid independent verifier control is accepted with `+0` trust gain.
7. **0:53–1:10 · Attack 3 — Bad Work, Penalty, Replay & Recovery (`7 / 8`)**: Resets sandbox and clicks **Bad work** → under a disclosed fixture, `analyst-mirage` wins discovery, signs an inflated `+$15.00` report (`$120` vs `$105`), passes signature check, fails independent SQL audit, loses `-15` once (`52 → 37`), triggers the **"Why the next hire changed"** counterfactual replay (flipping `#1` from Mirage to Vega on constant availability), and recovers with an honest analyst publishing `$105.00`.
8. **1:10–1:30 · Human Control (`8 / 8`)**: Checks **Step through handoffs**, runs a report to pause at a real backend checkpoint, clicks **Stop run**, and reloads the browser to prove the persisted stopped state remains intact with zero late commits.

## Upload Step for Submission Form
Upload `submission/TrustMesh-Demo.webm` to Google Drive (set sharing to **"Anyone with the link — Viewer"**) or Loom/YouTube Unlisted, verify playback in a signed-out/incognito window, and paste that shareable URL into the **Demo video** field.
