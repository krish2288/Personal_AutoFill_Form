# BUG_REPORT.md — PAFA Defect Ledger & Platform Hazards

**Status:** Phase 1.1 remediation complete and regression-tested (2026-12-10); findings `CX-P1-01`–`CX-P1-07` are **FIXED — PENDING INDEPENDENT RETEST**. Phase 2 remains gated on Codex retest and Project Owner approval.

---

## 1. Resolved Phase 1 Bugs

| ID | Severity | Symptom | Root Cause | Fix & Verification |
|---|---|---|---|---|
| **BUG-001** | P1 (Blocker) | Unpacked extension failed to load in Chromium (`Extensions.loadUnpacked`: `Could not load icon 'icon/16.png'`). | WXT v0.20+ defaults `publicDir` to `<root>/public`, so `src/public/icon/*.png` was not copied into `.output/chrome-mv3`. | Set `publicDir: 'src/public'` in `wxt.config.ts` and added icon-file existence assertion in `tests/e2e/extension.spec.ts` Test 1. **Verified Fixed** (`wxt build` + Playwright E2E). |
| **BUG-002** | P1 (Functional/Auth) | Dashboard (`dashboard.html`) received `Rejected malformed or unauthorized content-script message` when calling `PAFA_GET_PRIVACY_SNAPSHOT`. | `classifyMessageSender()` checked `if (sender.tab)` before checking `chrome-extension://<ownId>/`, misclassifying extension pages opened inside browser tabs as content scripts. | Updated `classifyMessageSender()` in `src/shared/security.ts` to validate `chrome-extension://<ownId>/` + `origin` + `frameId === 0` before checking `sender.tab`. **Verified Fixed** (Unit test + Playwright Test 2). |

---

## 2. Phase 1.1 Remediated Audit Findings (`CX-P1-01`–`CX-P1-07`)

See [PHASE_1_CODEX_REVIEW.md](docs/reviews/PHASE_1_CODEX_REVIEW.md) for original audit findings and [PHASE_1_1_REPAIR_REPORT.md](docs/reviews/PHASE_1_1_REPAIR_REPORT.md) for root causes, changed files, and test evidence.

| ID | Severity | Status | Summary of Repair & Regression Coverage |
|---|---|---|---|
| **CX-P1-01** | High | **FIXED — PENDING INDEPENDENT RETEST** | Fail-closed `ensureTrustedStorageAccessLevels()` verifying both `local` and `session` `setAccessLevel`, single in-flight deduplication promise, `assertProtectedStorageReady()` + `STORAGE_ISOLATION_FAILED` blocking, SW-routed `theme.ts`, and truthful Privacy snapshot reporting (`storage.test.ts`, `messageRouter.test.ts`, E2E Test 4 `ISOLATED` probe). |
| **CX-P1-02** | High | **FIXED — PENDING INDEPENDENT RETEST** | Operation-scoped (`operationId`, `nonce`, `expiresAt`), top-frame (`frameId: 0`), `documentId`-bound handshake (`InjectionResult.documentId`, `tabs.sendMessage(..., { frameId: 0, documentId })`, `MessageSender.documentId`), explicit timeout, and one-time consumption rejecting duplicate/replay/mismatched ACKs (`messageRouter.test.ts`, E2E Test 4). |
| **CX-P1-03** | Medium | **FIXED — PENDING INDEPENDENT RETEST** | Bounded mutex-serialized pending-operation map + per-tab connection status map (`storage.ts`), per-tab supersede cancellation (`OPERATION_SUPERSEDED`), and Side Panel `requestSeqRef` stale-response protection (`messageRouter.test.ts`, E2E Test 4 concurrent/rapid checks). |
| **CX-P1-04** | Medium | **FIXED — PENDING INDEPENDENT RETEST** | Document-bound `'connected'` state (`documentId`, `url`, `operationId`), full navigation/SPA/close cleanup in `src/background/lifecycle.ts`, and live `PAFA_PROBE_LIVENESS` validation in `computeTabStatus()` (`lifecycle.test.ts`, `messageRouter.test.ts`, E2E Test 4 `/form-a` -> `/form-b` invalidation). |
| **CX-P1-05** | Medium | **FIXED — PENDING INDEPENDENT RETEST** | Strict allowlist of `/sidepanel.html` (`sidepanel`) and `/dashboard.html` (`dashboard`) with per-role message authorization, `.strict()` Zod schemas, strict `DashboardRouteSchema` enum, and `isTrustedBackgroundSender()` validation (`messages.test.ts`, `security.test.ts`, `messageRouter.test.ts`, E2E Test 3). |
| **CX-P1-06** | Low | **FIXED — PENDING INDEPENDENT RETEST** | Synchronous `sidePanel.open` with persisted sanitized `LaunchDiagnostic` (`SIDEPANEL_OPEN_FAILED`) + dismissible banner, plus inline error recovery UI on failed `PAFA_OPEN_DASHBOARD` (`lifecycle.test.ts`). |
| **CX-P1-07** | Low | **FIXED — PENDING INDEPENDENT RETEST** | Structured `URL.hostname` / `URL.pathname` store matching in `evaluateUrlScriptability()`, rejecting lookalike hosts/paths (`permissions.test.ts`). |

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
