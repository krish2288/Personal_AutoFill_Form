# PAFA Phase 1.1 Security Hardening & Defect Repair Report

**Date:** 2026-12-10  
**Repair Agent:** Google Antigravity  
**Baseline Reviewed:** Commit `fde3839` per [PHASE_1_CODEX_REVIEW.md](PHASE_1_CODEX_REVIEW.md)  
**Overall Repair Status:** **REPAIRED & REGRESSION-VERIFIED — PENDING INDEPENDENT CODEX RETEST & MANUAL RETAIL BROWSER SMOKE VERIFICATION**

---

## 1. Defect Repair Ledger (`CX-P1-01`–`CX-P1-07`)

| Finding ID | Severity | Status | Root Cause Summary | Files Changed |
|---|---|---|---|---|
| **CX-P1-01** | High | **FIXED — PENDING INDEPENDENT RETEST** | `ensureTrustedStorageAccessLevels()` skipped missing `setAccessLevel` functions (`if (typeof ... === 'function')`), returned `true` silently when APIs were absent, retained stale `accessLevelApplied = true` on subsequent errors, lacked concurrency deduplication, and `messageRouter.ts` / `theme.ts` did not gate protected storage operations on enforcement success. | `src/shared/storage.ts`, `src/shared/messages.ts`, `src/shared/theme.ts`, `src/background/messageRouter.ts`, `src/entrypoints/background.ts`, `src/entrypoints/dashboard/App.tsx`, `src/entrypoints/sidepanel/App.tsx`, `tests/unit/storage.test.ts`, `tests/unit/messageRouter.test.ts`, `tests/e2e/extension.spec.ts` |
| **CX-P1-02** | High | **FIXED — PENDING INDEPENDENT RETEST** | Connectivity checks ignored `InjectionResult.documentId`, ignored `MessageSender.documentId`, skipped `expiresAt` expiry enforcement, lacked an application-level ping timeout, failed to check one-time ACK consumption cleanly, and did not prevent replay/duplicate ACKs after acceptance or completion. | `src/shared/messages.ts`, `src/shared/security.ts`, `src/shared/storage.ts`, `src/background/messageRouter.ts`, `src/entrypoints/connectivity.ts`, `tests/unit/messageRouter.test.ts`, `tests/e2e/extension.spec.ts` |
| **CX-P1-03** | Medium | **FIXED — PENDING INDEPENDENT RETEST** | Concurrent checks shared single session keys (`pafa_session_pending_challenge` and `pafa_session_last_status`), allowing overlapping or out-of-order checks across tabs or rapid clicks to overwrite/delete each other's challenge or status. Side Panel also lacked async request sequence guards. | `src/shared/storage.ts`, `src/background/messageRouter.ts`, `src/entrypoints/sidepanel/App.tsx`, `tests/unit/messageRouter.test.ts`, `tests/e2e/extension.spec.ts` |
| **CX-P1-04** | Medium | **FIXED — PENDING INDEPENDENT RETEST** | `computeTabStatus()` matched cached `connected` status using `last.report.origin === scriptability.origin` without `url` or `documentId` liveness validation, and `tabs.onUpdated` cleared only `authorizedTabs` without clearing `tabStatuses` or pending operations. Same-origin navigation kept showing the previous unloaded document as `Connected`. | `src/shared/messages.ts`, `src/shared/storage.ts`, `src/background/lifecycle.ts`, `src/background/messageRouter.ts`, `src/entrypoints/background.ts`, `src/entrypoints/connectivity.ts`, `tests/unit/lifecycle.test.ts`, `tests/unit/messageRouter.test.ts`, `tests/e2e/extension.spec.ts` |
| **CX-P1-05** | Medium | **FIXED — PENDING INDEPENDENT RETEST** | `classifyMessageSender()` trusted any `chrome-extension://<id>/*` path without an entrypoint allowlist, accepted missing `origin`/`frameId`, allowed unbounded `route` strings on `PAFA_OPEN_DASHBOARD`, and gave identical privileges to `sidepanel.html` and `dashboard.html`; `connectivity.ts` and `sidepanel/App.tsx` checked only `sender.id`. | `src/shared/messages.ts`, `src/shared/security.ts`, `src/background/messageRouter.ts`, `src/entrypoints/connectivity.ts`, `src/entrypoints/sidepanel/App.tsx`, `src/entrypoints/dashboard/App.tsx`, `tests/unit/messages.test.ts`, `tests/unit/security.test.ts`, `tests/unit/messageRouter.test.ts`, `tests/e2e/extension.spec.ts` |
| **CX-P1-06** | Low | **FIXED — PENDING INDEPENDENT RETEST** | `browser.sidePanel.open()` in `background.ts` swallowed errors via `.catch(() => undefined)` without diagnostics, and `sidepanel/App.tsx` `handleOpenDashboard` did not inspect `ServiceWorkerResponse` or catch rejections. | `src/shared/messages.ts`, `src/shared/storage.ts`, `src/background/lifecycle.ts`, `src/background/messageRouter.ts`, `src/entrypoints/background.ts`, `src/entrypoints/sidepanel/App.tsx`, `tests/unit/lifecycle.test.ts` |
| **CX-P1-07** | Low | **FIXED — PENDING INDEPENDENT RETEST** | `evaluateUrlScriptability()` checked `href.startsWith(storePrefix)`, misclassifying unrelated hosts (`https://chromewebstore.google.com.example.invalid/demo`) and paths (`https://microsoftedge.microsoft.com/addons-example`, `https://chrome.google.com/webstore-docs`). | `src/shared/permissions.ts`, `tests/unit/permissions.test.ts` |

*(Also fixed during accessibility E2E regression: removed CSS `transition-colors` on navigation/primitive buttons in `src/entrypoints/dashboard/App.tsx` and `src/components/ui/Primitives.tsx`, which caused mid-transition WCAG AA contrast drops during immediate clicks and theme toggles.)*

---

## 2. Detailed Verification & Remaining Limitations per Finding

### `CX-P1-01` — Fail-Closed Storage Isolation
- **Repair:** `ensureTrustedStorageAccessLevels()` uses a single deduplicated in-flight promise (`inFlightIsolationPromise`) and explicit `StorageIsolationStatus` states (`'uninitialized' | 'enforced' | 'unavailable' | 'failed'`). Both `storage.local.setAccessLevel` and `storage.session.setAccessLevel` must be functions and both must resolve with `'TRUSTED_CONTEXTS'`. Protected helpers in `storage.ts` call `assertProtectedStorageReady()`, theme persistence routes through Service Worker `PAFA_GET_THEME` / `PAFA_SET_THEME`, and `handleRuntimeMessage` blocks protected storage operations with `STORAGE_ISOLATION_FAILED` while `PAFA_GET_PRIVACY_SNAPSHOT` reports `storageAccessLevelEnforced: false` whenever failed/unavailable.
- **Test Evidence:** `tests/unit/storage.test.ts` (4 tests: dual enforcement, missing local/session API, local/session/partial rejections, concurrent deduplication & SW restart reset via `resetStorageIsolationState()`), `tests/unit/messageRouter.test.ts` (blocking + slow-init serialization + truthful privacy snapshot), and `tests/e2e/extension.spec.ts` Test 4 (`chrome.scripting.executeScript({ world: 'ISOLATED' })` confirming denial of both `chrome.storage.local.get(null)` and `chrome.storage.session.get(null)` inside real Chromium).
- **Remaining Limitation:** None for Phase 1 storage scope; future Phase 2 IndexedDB vault encryption builds on this gate.

### `CX-P1-02` — Document-Bound, Operation-Scoped Connectivity Handshake
- **Repair:** Kept genuine `tabs.sendMessage` + `PAFA_CONTENT_ACK` runtime round-trip (so real SW <-> content script messaging verification remains intact) while binding every operation to `{ operationId, operationType: 'CONNECTIVITY_CHECK', nonce, tabId, frameId: 0, expectedDocumentId, expectedOrigin, createdAt, expiresAt }` (`5,000 ms` default deadline enforced via `Promise.race` with timer cleanup). `executeScript` captures `InjectionResult[0].documentId` (Chrome 106+ against `minimum_chrome_version: "120"` baseline), targets `tabs.sendMessage(tabId, ..., { frameId: 0, documentId })`, enforces one-time state transition (`injecting` -> `awaiting_ack` -> `acknowledged` -> `consumed`), and re-verifies URL stability before persisting `'connected'`.
- **Test Evidence:** `tests/unit/messageRouter.test.ts` (valid ACK, wrong tab, subframe `frameId: 2`, wrong `documentId`, wrong nonce, duplicate ACK on same op, post-consume replay ACK, missing `documentId` from `executeScript`, and real deadline timeout `timeoutMs: 25`), plus `tests/e2e/extension.spec.ts` Test 4 (`documentId` + `operationId` verified).
- **Remaining Limitation:** Natural Chrome ~30 s idle SW termination during an active check cannot be forced easily inside automated Playwright headless tests (manual/DevTools check noted in `TEST_REPORT.md`).

### `CX-P1-03` — Concurrency & Operation-Scoped State
- **Repair:** Replaced shared singleton session slots with bounded per-operation map (`pafa_session_pending_operations`, capped at 24 entries with settled TTL pruning) and per-tab status map (`pafa_session_tab_statuses`), serialized through `withSessionMutex`. Starting a new check on the same tab atomically supersedes prior in-flight operations for that tab (`OPERATION_SUPERSEDED`), while checks across distinct tabs execute independently. Side Panel tracks monotonic `requestSeqRef` so stale async status fetches cannot overwrite newer responses.
- **Test Evidence:** `tests/unit/messageRouter.test.ts` (concurrent `tab 201` + `tab 202` + delayed slow op finishing with failure after newer `Fast Alpha` check succeeded) and `tests/e2e/extension.spec.ts` Test 4 (concurrent rapid clicks on Tab 1 + concurrent Tab 2 check in real Chromium).

### `CX-P1-04` — Stale Connection State & Navigation Invalidation
- **Repair:** `ConnectionStatus` `'connected'` records `documentId`, `url`, and `operationId`. `handleTabUpdated` cancels pending operations and clears `tabStatuses[tabId]` on `changeInfo.status === 'loading'` OR `typeof changeInfo.url === 'string'` (including same-origin loads and document-preserving SPA `history.pushState`/`replaceState` route updates), preserving `authorizedTabs[tabId]` on same-origin navigations and clearing it on cross-origin/restricted navigations. `computeTabStatus()` double-checks `tab.url === stored.report.url` and probes active document liveness (`PAFA_PROBE_LIVENESS` targeted to `{ frameId: 0, documentId }`) so even same-URL reloads with dead `documentId` invalidate immediately. `handleTabRemoved` cleans up all tab state.
- **Test Evidence:** `tests/unit/lifecycle.test.ts`, `tests/unit/messageRouter.test.ts` (exact `/form-a` -> `/form-b` same-origin navigation reproduction), and `tests/e2e/extension.spec.ts` Test 4 (real Chromium `/form-a` -> `/form-b` invalidates to `idle` / `Ready` before re-check, re-check produces a new `documentId`, tab close updates Side Panel cleanly).

### `CX-P1-05` — Strict Trusted UI Role Authorization & Schema Hardening
- **Repair:** `classifyMessageSender()` validates strict `chrome-extension:` URL authority (`protocol`, `hostname === ownExtensionId`, empty userinfo/port, `origin`), requires `sender.origin === expectedExtensionOrigin`, enforces `sender.frameId === 0` whenever `sender.tab` is set (`frameId === undefined` allowed only for non-tab native Side Panel context), and restricts paths to strict allowlist `'/sidepanel.html'` (`role: 'sidepanel'`) and `'/dashboard.html'` (`role: 'dashboard'`). `isMessageTypeAuthorizedForRole()` isolates `sidepanel` vs `dashboard` capabilities (`dashboard` cannot trigger tab checks; `sidepanel` cannot query privacy snapshot directly). All Zod request/response schemas enforce `.strict()`, `PAFA_OPEN_DASHBOARD.route` enforces `DashboardRouteSchema` enum, and `connectivity.ts` + `sidepanel/App.tsx` validate incoming events with `isTrustedBackgroundSender()`.
- **Test Evidence:** `tests/unit/messages.test.ts`, `tests/unit/security.test.ts`, `tests/unit/messageRouter.test.ts`, and `tests/e2e/extension.spec.ts` Test 3 (unexpected paths, extra keys, bad route, `sidepanel` calling `PAFA_GET_PRIVACY_SNAPSHOT`, `dashboard` calling `PAFA_CHECK_TAB_CONNECTION`).

### `CX-P1-06` — Launch Error Propagation & Diagnostics
- **Repair:** `handleActionClicked()` initiates `browser.sidePanel.open(...)` synchronously within the user gesture, catches rejections cleanly instead of swallowing them, logs sanitized diagnostics, persists `LaunchDiagnostic` (`SIDEPANEL_OPEN_FAILED` + recovery guidance) in session storage, and broadcasts `PAFA_TAB_CONTEXT_CHANGED` (`launch_diagnostic`). Side Panel renders dismissible launch diagnostics and handles rejected/error `PAFA_OPEN_DASHBOARD` responses with inline recovery alerts.
- **Test Evidence:** `tests/unit/lifecycle.test.ts` (`sidePanel.open` rejection and missing window/tab failure cases cleanly capture and persist `SIDEPANEL_OPEN_FAILED`).
- **Remaining Limitation:** Native toolbar `sidePanel.open` failure UI presentation inside the actual Chrome Side Panel drawer remains `MANUAL VERIFICATION REQUIRED`.

### `CX-P1-07` — Structured URL Restriction Matching
- **Repair:** `evaluateUrlScriptability()` uses `URL.hostname` and `URL.pathname` segment boundaries: `chromewebstore.google.com` (all paths), `chrome.google.com` (`/webstore` or `/webstore/*`), and `microsoftedge.microsoft.com` (`/addons` or `/addons/*`), plus protocol/opaque-origin checks.
- **Test Evidence:** `tests/unit/permissions.test.ts` (covers `chromewebstore.google.com.example.invalid/demo`, `microsoftedge.microsoft.com/addons-example`, `chrome.google.com/webstore-docs`, `accounts.google.com`, restricted schemes, and actual stores).

---

## 3. Summary of Automated & Manual Verification Gates

- **TypeScript (`npm.cmd run typecheck`):** PASS (0 errors).
- **ESLint (`npm.cmd run lint`):** PASS (0 errors, 0 warnings).
- **Vitest (`npm.cmd run test:unit`):** PASS — **6 test files, 32 tests passed**.
- **Builds (`npm.cmd run build`, `npm.cmd run build:edge`):** PASS — `.output/chrome-mv3` (`557.46 kB`) and `.output/edge-mv3` (`557.46 kB`), identical Phase 1 least-privilege manifests (`activeTab`, `scripting`, `storage`, `sidePanel`; `minimum_chrome_version: "120"`; no `host_permissions` / `content_scripts` / `default_popup`).
- **Playwright MV3 + `axe-core` (`npm.cmd run test:e2e`, Chromium `159.0.8154.6`):** PASS — **4/4 E2E test suites passed** (Tests 1–3 on unmodified `.output/chrome-mv3`; Test 4 on clearly separated ephemeral `os.tmpdir()` copy with `http://127.0.0.1/*`).
- **npm Audit (`npm.cmd audit --audit-level=moderate`):** PASS — **0 vulnerabilities**.
- **Phase 2 Vault Spec (`SECURITY.md`, `DECISIONS.md` `ADR-011`):** Refined and documented (implementation **not** started).
- **Remaining Gates (`MANUAL VERIFICATION REQUIRED`):**
  1. Independent OpenAI Codex retest of Phase 1.1 changes.
  2. Manual smoke verification of unmodified `.output/chrome-mv3` & `.output/edge-mv3` in isolated retail Chrome/Edge profiles (native toolbar icon gesture -> native Side Panel drawer -> `activeTab` Check Connection -> same-origin/cross-origin nav -> tab switch/close -> restricted page).
  3. Runtime testing on oldest supported `Chrome 120` binary (current automated test browser is Chromium 159).
