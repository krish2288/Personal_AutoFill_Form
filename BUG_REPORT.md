# BUG_REPORT.md — PAFA Defect Ledger & Platform Hazards

**Status:** Phase 1.3 production authorization repairs (`CX-P1-09`–`CX-P1-11`) implemented and regression-tested locally. Native retail Chrome/Edge toolbar smoke verification and independent review remain required before Phase 2.

## Phase 1.3 Authorization Repair Summary

| ID | Severity | Symptom | Root Cause | Repair Status |
|---|---|---|---|---|
| **CX-P1-09** | High | Already-open Side Panel remained stuck showing `"Authorization Required — Click the PAFA toolbar icon on this tab and retry."` even after clicking the toolbar action. | `handleActionClicked()` only updated `pafa_session_authorized_tabs` without firing `pafa_authorization_changed` or clearing prior cached non-connected results (`needs_gesture`), and `sidepanel/App.tsx` did not subscribe to authorization change hints. | **FIXED — PENDING MANUAL RETAIL & INDEPENDENT VERIFICATION** |
| **CX-P1-10** | Medium | Side Panel tab status and checks could target the wrong browser window or be disrupted by background/other-window tab events. | Side Panel omitted `windowId`, `resolveTab` fell back to `{ active: true, currentWindow: true }` / cross-window queries, and panel `tabs.*` / `storage.onChanged` listeners ran unfiltered across windows. Also caught a pre-`tabs.set` ownership bug where cross-window `NO_ACTIVE_TAB` rejections were overwritten as `OPERATION_SUPERSEDED`. | **FIXED — PENDING MANUAL RETAIL & INDEPENDENT VERIFICATION** |
| **CX-P1-11** | High | Valid `activeTab` grants could be falsely blocked as `Authorization Required` when `tab.url` was temporarily omitted, while `computeTabStatus` / `runConnectionCheck` ignored authorization hints vs Chrome `executeScript` enforcement. | `connections.ts` gated `runConnectionCheck()` on `tab.url` visibility rather than invoking Chrome's `browser.scripting.executeScript` enforcement, and `!tab.url` passive status returned stale `hint` after clearing it on failed `live()`. Now hints are advisory-only, missing `tab.url` passes to `executeScript`, and Chrome permission/restricted errors clear stale hints cleanly. | **FIXED — PENDING MANUAL RETAIL & INDEPENDENT VERIFICATION** |

See [PHASE_1_3_AUTHORIZATION_REPAIR.md](docs/reviews/PHASE_1_3_AUTHORIZATION_REPAIR.md) for full root causes, files modified, regression coverage, and manual smoke-test instructions.

## Phase 1.2 disposition

| IDs | Repair status |
| --- | --- |
| CX-P1-01, CX-P1-07 | Previously independently verified. Storage denial, initialization failures and URL matching regressions passed again. |
| CX-P1-02, CX-P1-03, CX-P1-04 | Repaired and locally verified. Native document results, full deadline, worker-local ownership and synchronous invalidation replaced the persisted ACK protocol. |
| CX-P1-05 | Repaired. Content scripts have no command endpoint. Protected UI requests retain exact path, role and schema checks. |
| CX-P1-06 | Repaired. Launch errors use bounded allowlisted messages and recovery hints. Native retail launch still requires a smoke test. |
| CX-P1-08 | Repaired and reproduced ordering retested. Packaged panel controls recovered after tab switch and timeout. |

The Phase 1.1 table below records the historical independent verdict. See the [Phase 1.2 handover](docs/reviews/PHASE_1_2_CODEX_REPAIR.md) for current verification.

---

## 1. Resolved Phase 1 Bugs

| ID | Severity | Symptom | Root Cause | Fix & Verification |
|---|---|---|---|---|
| **BUG-001** | P1 (Blocker) | Unpacked extension failed to load in Chromium (`Extensions.loadUnpacked`: `Could not load icon 'icon/16.png'`). | WXT v0.20+ defaults `publicDir` to `<root>/public`, so `src/public/icon/*.png` was not copied into `.output/chrome-mv3`. | Set `publicDir: 'src/public'` in `wxt.config.ts` and added icon-file existence assertion in `tests/e2e/extension.spec.ts` Test 1. **Verified Fixed** (`wxt build` + Playwright E2E). |
| **BUG-002** | P1 (Functional/Auth) | Dashboard (`dashboard.html`) received `Rejected malformed or unauthorized content-script message` when calling `PAFA_GET_PRIVACY_SNAPSHOT`. | `classifyMessageSender()` checked `if (sender.tab)` before checking `chrome-extension://<ownId>/`, misclassifying extension pages opened inside browser tabs as content scripts. | Updated `classifyMessageSender()` in `src/shared/security.ts` to validate `chrome-extension://<ownId>/` + `origin` + `frameId === 0` before checking `sender.tab`. **Verified Fixed** (Unit test + Playwright Test 2). |

---

## 2. Independent Phase 1.1 Retest Findings

See [PHASE_1_CODEX_REVIEW.md](docs/reviews/PHASE_1_CODEX_REVIEW.md) for original audit findings and [PHASE_1_1_REPAIR_REPORT.md](docs/reviews/PHASE_1_1_REPAIR_REPORT.md) for root causes, changed files, and test evidence.

| ID | Severity | Status | Summary of Repair & Regression Coverage |
|---|---|---|---|
| **CX-P1-01** | High | **FIX VERIFIED** | Independent tests verified missing, rejected and partial initialization, deduplication, fail-closed routing, and actual isolated content-script denial for both storage areas. |
| **CX-P1-02** | High | **PARTIALLY VERIFIED** | Document-bound one-time ACK and post-injection timeout passed. Coverage still needs the pre-injection deadline and navigation/publication races. |
| **CX-P1-03** | Medium | **STILL FAILING** | Chromium reproduced an older successful check overwriting a newer one after ACK consumption. Per-tab publication and invalidation must enforce ownership through the final write. |
| **CX-P1-04** | Medium | **PARTIALLY VERIFIED** | The original same-origin defect did not recur. Chromium covered SPA navigation, reload, and a forced worker restart. Late status reads and writes can still race with invalidation. |
| **CX-P1-05** | Medium | **PARTIALLY VERIFIED** | Role and exact UI path checks passed. Background sender validation does not positively identify the worker among tabless own-extension contexts. |
| **CX-P1-06** | Low | **PARTIALLY VERIFIED** | Launch diagnostics and recovery text are present. Raw exception text is truncated rather than redacted, and synchronous toolbar API failure is outside the local catch. Native verification remains required. |
| **CX-P1-07** | Low | **FIX VERIFIED** | Exact host and path matching passed for stores, lookalikes, unrelated paths, malformed URLs, and supported HTTPS URLs. |
| **CX-P1-08** | Medium | **OPEN — REPRODUCED** | Switching tabs during a check leaves Check Connection and Refresh Status disabled after the earlier operation finishes. Reproduced with the packaged panel UI in isolated Chromium. |

Evidence and follow-up tests are in the [independent retest](docs/reviews/PHASE_1_1_CODEX_RETEST.md).

---

## 3. Known Limitations & Scope Boundaries

| ID | Category | Description & Impact | Mitigation / Target Phase |
|---|---|---|---|
| **LIM-001** | Testing Boundary | Playwright cannot click Chrome's native toolbar icon to grant `activeTab` or open Chrome's native Side Panel drawer; retail Chrome/Edge block `--load-extension` CLI flags. | Automated E2E covers unmodified build boundaries (`needs_gesture`, `restricted`) + ephemeral `127.0.0.1` copy for content-script handshake; manual retail Chrome/Edge smoke test documented in `README.md`. |
| **LIM-002** | Compatibility | `minimum_chrome_version: "120"` is declared and APIs verified against docs, but automated tests ran on Chromium 159 (`playwright` `chromium-1255`). Chrome 120 runtime remains unverified. | Test on target Chrome/Edge versions if available during manual smoke check and Phase 7/9. |
| **LIM-003** | Scope (Expected) | Profiles, Encrypted Vault, Résumé Import, Answer Bank, Form Detection, Matching, and Filling are intentionally **Not Yet Implemented** in Phase 1 / Phase 1.1. | Scheduled for Phases 2–5 after Phase 2 authorization. |

---

## 4. Pre-Implementation Platform Hazards Watchlist (Phases 2–5)

- **HAZ-001:** `activeTab` does not fire from Side Panel clicks and resets on cross-origin navigation (addressed via toolbar gesture in Phase 1; per-origin `optional_host_permissions` deferred to Phase 3+).
- **HAZ-002:** `chrome.storage.local` defaults to `TRUSTED_AND_UNTRUSTED_CONTEXTS` -> Phase 1.1 fails closed on both `local` and `session` `setAccessLevel`; Phase 2 will store sensitive data encrypted in IndexedDB (`AES-256-GCM` per `SECURITY.md` §3).
- **HAZ-003:** MV3 service workers terminate after ~30s idle -> Phase 1.1 persists operation/tab state in `browser.storage.session` and registers listeners synchronously at top level; Phase 2 vault must enforce `expiresAt` clock checks on every wake/request rather than trusting `setTimeout`.
- **HAZ-004:** `<input type="file">` prohibits arbitrary disk paths and some dropzones reject synthetic `DataTransfer` `FileList` -> handle with explicit confirmation and manual fallback in Phase 5.
