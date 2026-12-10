# PAFA Phase 1.3 — Production Authorization Repair Report

**Date:** 2026-12-10  
**Baseline Commit:** `bb6c055`  
**Target Environment:** Chrome / Edge Manifest V3 (`minimum_chrome_version: "120"`)  
**Status:** Local automated verification passed (`50/50` unit, `7/7` E2E, clean Chrome & Edge builds). Native retail Chrome/Edge toolbar smoke test remains **MANUAL VERIFICATION REQUIRED**.

---

## 1. Confirmed Root Causes & Exact Repairs

### `CX-P1-09` (High) — Stale Already-Open Side Panel After Toolbar Action Click
- **Root Cause:**
  1. `handleActionClicked()` in `src/background/lifecycle.ts` wrote `pafa_session_authorized_tabs` without emitting an authorization-changed session signal and without clearing prior cached non-connected results (`needs_gesture` / `error`) in `src/background/connections.ts`.
  2. When `tab.url` was temporarily unavailable during `action.onClicked`, no session update signal fired at all.
  3. `src/entrypoints/sidepanel/App.tsx` listened only to `pafa_connection_changed` and `pafa_session_launch_diagnostic`, so an already-open Side Panel remained stuck displaying `"Authorization Required — Click the PAFA toolbar icon on this tab and retry."` until manually refreshed or remounted.
- **Repairs Implemented:**
  - `src/shared/storage.ts`: Added `SESSION_AUTH_CHANGED_KEY` (`pafa_authorization_changed`), `SESSION_CONNECTION_CHANGED_KEY` (`pafa_connection_changed`), `windowId` field on `AuthorizedTabRecord`, atomic dual writes inside `recordAuthorizedTab()`, and explicit `publishAuthorizationChangedSignal()`, `publishConnectionChangedSignal()`, and `clearAuthorizedTab(tabId, { notify, windowId })` helpers without using `runtime.sendMessage` broadcasts.
  - `src/background/lifecycle.ts`: Preserved `browser.sidePanel.open(openTarget)` synchronously before the first `await`, added `clearNonConnectedResult(targetTabId)` on toolbar click, and emitted `pafa_authorization_changed` both for valid HTTP/HTTPS grants (including `!tab.url`) and when clearing restricted URLs.
  - `src/entrypoints/sidepanel/App.tsx`: Subscribed `storage.onChanged` to `SESSION_AUTH_CHANGED_KEY` (`pafa_authorization_changed`), `SESSION_CONNECTION_CHANGED_KEY` (`pafa_connection_changed`), and `pafa_session_launch_diagnostic`, cancelling stale busy state safely and triggering one `fetchTabStatus()` refresh without loops.

### `CX-P1-10` (Medium) — Window & Tab Targeting Ambiguity and Unfiltered Listeners
- **Root Cause:**
  1. Side Panel requests omitted `windowId`, causing background tab resolution to rely on `{ active: true, currentWindow: true }` / cross-window fallbacks that could resolve the wrong window when multiple windows, DevTools, or extension tabs were focused.
  2. Side Panel `tabs.onActivated`, `tabs.onRemoved`, `tabs.onUpdated`, and `storage.onChanged` listeners fired unconditionally across all open browser windows and background tabs.
  3. During repair verification, cross-window explicit tab targeting (`{ windowId, tabId }`) initially hit a pre-`tabs.set` ownership check in `runConnectionCheck()` that overwrote `NO_ACTIVE_TAB` with `OPERATION_SUPERSEDED`.
- **Repairs Implemented:**
  - `src/shared/messages.ts`: Extended `PAFA_GET_TAB_STATUS` and `PAFA_CHECK_TAB_CONNECTION` inside `.strict()` `TrustedUiRequestSchema` with optional non-negative integer `windowId` and `tabId`.
  - `src/entrypoints/sidepanel/App.tsx`: Added `resolveOwningWindowId()` via `browser.windows.getCurrent()`, failing closed with explicit recovery guidance if Chrome cannot identify the Side Panel's window; bound outgoing requests to `windowId`; tracked `windowIdRef` and `activeTabIdRef`; filtered `tabs.onActivated`, `tabs.onUpdated`, `tabs.onRemoved`, and session change signals by owning window / active tab.
  - `src/background/messageRouter.ts`: Passed `{ windowId: uiRequest.windowId, tabId: uiRequest.tabId }` into `computeTabStatus()` and `runConnectionCheck()`, and tagged `publishConnectionChangedSignal()` with `{ tabId, windowId }`.
  - `src/background/connections.ts`: Replaced `lookup()` with strict `resolveTab(target)` verifying `tab.windowId === windowId` for `{ tabId, windowId }` and querying strictly `{ active: true, windowId }` without cross-window fallback. Tracked `registeredTabId` separately so failed `resolveTab()` calls return `NO_ACTIVE_TAB` without falsely raising `OPERATION_SUPERSEDED`.

### `CX-P1-11` (High) — Over-Strict `tab.url` Gate Instead of Chrome Permission Enforcement
- **Root Cause:**
  1. Without the broad `tabs` permission, `tab.url` can be temporarily absent even when an `activeTab` grant is valid or needs to be tested via Chrome's runtime enforcement. Treating `!tab.url` as automatic `needs_gesture` blocked legitimate checks and caused false `"Authorization Required"` prompts.
  2. Additionally, when `!tab.url` passive checks in `computeTabStatus()` failed `live()` and called `clearAuthorizedTab(id)`, a stale local `hint` variable caused that same invocation to return `'idle'` instead of `'needs_gesture'`.
- **Repairs Implemented:**
  - `src/background/connections.ts`: Kept `pafa_session_authorized_tabs` strictly as a UI/lifecycle hint inside passive `computeTabStatus()` (never auto-injecting scripts passively, returning `'idle'` with toolbar-hint message when `!tab.url && hint`, and nullifying `hint` after `clearAuthorizedTab(id)` on failed liveness). Updated explicit `runConnectionCheck()` to execute `browser.scripting.executeScript` even when `tab.url` is absent, classify real Chrome errors via `classifyScriptExecutionError()` (`RESTRICTED_URL`, `needs_gesture`, `NAVIGATION_INTERRUPTED`, `INJECTION_FAILED`), and clear stale `authorizedTab` hints only on permission denial (`needs_gesture`) or restricted URLs while preserving Phase 1.2 ownership, deadline, and post-injection document validation invariants.

---

## 2. Files Modified & Created

- **Source Files Modified:**
  - [src/shared/messages.ts](../../src/shared/messages.ts)
  - [src/shared/storage.ts](../../src/shared/storage.ts)
  - [src/background/lifecycle.ts](../../src/background/lifecycle.ts)
  - [src/background/connections.ts](../../src/background/connections.ts)
  - [src/background/messageRouter.ts](../../src/background/messageRouter.ts)
  - [src/entrypoints/sidepanel/App.tsx](../../src/entrypoints/sidepanel/App.tsx)
- **Test Files Added / Updated:**
  - [tests/unit/messages.test.ts](../../tests/unit/messages.test.ts)
  - [tests/unit/authorization.test.ts](../../tests/unit/authorization.test.ts)
  - [tests/e2e/authorization.spec.ts](../../tests/e2e/authorization.spec.ts)
- **Documentation Updated / Created:**
  - [ARCHITECTURE.md](../../ARCHITECTURE.md)
  - [BUG_REPORT.md](../../BUG_REPORT.md)
  - [TEST_REPORT.md](../../TEST_REPORT.md)
  - [PROGRESS.md](../../PROGRESS.md)
  - [docs/reviews/PHASE_1_3_AUTHORIZATION_REPAIR.md](PHASE_1_3_AUTHORIZATION_REPAIR.md)

---

## 3. Regression & Build Evidence (Verified After Final Code/Test Edit)

| Check | Command | Observed Result |
|---|---|---|
| TypeScript Strict Check | `npm.cmd run typecheck` | **PASS** (`tsc --noEmit` 0 errors) |
| ESLint | `npm.cmd run lint` | **PASS** (`eslint .` 0 errors, 0 warnings) |
| Unit Tests | `npm.cmd run test:unit` | **PASS** (**50/50** across 7 suites in `2.34 s`, including 9 new tests in `tests/unit/authorization.test.ts` + schema boundary checks in `tests/unit/messages.test.ts`) |
| Production Chrome Build | `npm.cmd run build` | **PASS** (`.output/chrome-mv3`, `462.40 kB`, `999 ms`) |
| Production Edge Build | `npm.cmd run build:edge` | **PASS** (`.output/edge-mv3`, `462.40 kB`, `1.019 s`) |
| Playwright MV3 E2E | `npm.cmd run test:e2e` | **PASS** (**7/7** in `17.6 s`: `authorization.spec.ts` 2/2 on unmodified `.output/chrome-mv3`; `extension.spec.ts` 5/5 across unmodified manifest/Dashboard/Side Panel + loopback handshake/concurrency checks) |

**Generated Production Manifests Inspected (`.output/chrome-mv3/manifest.json` & `.output/edge-mv3/manifest.json`):**
- Identical MV3 output (`771 B`), `minimum_chrome_version: "120"`, `permissions: ["activeTab", "scripting", "storage", "sidePanel"]`, `content_security_policy.extension_pages: "script-src 'self'; object-src 'self';"`, zero `tabs`, `host_permissions`, `optional_host_permissions`, `content_scripts`, or `debugger`.

---

## 4. Remaining Limitations & Manual Retail Smoke Test Instructions

- **Simulated vs Native Toolbar Action:** Automated Playwright tests cannot click Chrome/Edge's native browser-chrome toolbar action button to grant real `activeTab` permissions or launch the native Side Panel drawer (`MANUAL VERIFICATION REQUIRED`).
- **Untested Versions / Idle States:** `minimum_chrome_version: "120"` binary and natural ~30s MV3 service worker suspension were not executed in this environment.

### Manual Retail Smoke Test Steps (Chrome & Edge)
1. Open a clean/isolated Chrome or Edge profile -> `chrome://extensions` (or `edge://extensions`) -> enable **Developer mode** -> **Load unpacked** `.output/chrome-mv3` (Chrome) or `.output/edge-mv3` (Edge).
2. Confirm Permissions show no broad host/site permissions (`activeTab`, `scripting`, `storage`, `sidePanel` behavior only).
3. Open a standard HTTPS webpage (e.g., `https://example.com`).
4. Click the **PAFA toolbar icon**:
   - Confirm the native Side Panel opens immediately (preserving user gesture) and transitions cleanly from `Authorization Required` (if opened earlier) to `Ready` without reload or remount.
5. Click **Check Connection**:
   - Confirm status updates to **Connected** displaying the verified document origin/title.
6. Test navigation & window lifecycle:
   - Same-origin navigation -> reverts to **Ready** (not stale **Connected**), re-check succeeds without re-clicking toolbar.
   - Cross-origin navigation -> reverts to **Authorization Required** (`needs_gesture`), requiring a fresh toolbar click.
   - Open a second browser window (`chrome://version` or another site) focused -> verify Window 1's Side Panel remains bound to Window 1's active tab and background tab switches in Window 2 do not disrupt Window 1.
   - Open `chrome://settings` -> click **Check Connection** -> displays **Restricted Page**.
