# PROGRESS.md — PAFA Current Project State

**Current phase:** Phase 1.3 production authorization repairs (`CX-P1-09`–`CX-P1-11`) implemented and regression-tested locally.
**Next gate:** Manual retail Chrome/Edge native toolbar smoke verification and independent review, followed by Project Owner approval for Phase 2.

- [x] Repaired toolbar-to-Side-Panel authorization sync (`CX-P1-09`), strict owning `windowId`/`tabId` resolution and listener filtering (`CX-P1-10`), and real Chrome `executeScript` permission detection when `tab.url` is temporarily absent (`CX-P1-11`).
- [x] Passed `typecheck`, `lint`, **50/50** unit tests across 7 suites, Chrome & Edge MV3 production builds (`462.40 kB` each), and **7/7** Playwright E2E tests in isolated Chromium.
- [ ] Perform manual retail Chrome/Edge native toolbar smoke check per [PHASE_1_3_AUTHORIZATION_REPAIR.md](docs/reviews/PHASE_1_3_AUTHORIZATION_REPAIR.md) and complete independent verification before Phase 2.

---

## 1. Completed Tasks

### Phase 0 (Approved 2026-12-10 · Checkpoint `c640a47`)
- [x] Requirements, official MV3/library research, competitor/OSS analysis, architecture, security specification, test plan, and owner decisions `OD-001`–`OD-007`.

### Phase 1 (Completed 2026-12-10 · Checkpoint `fde3839`)
- [x] Initialized WXT (`0.21.5`) + React (`19.3.1`) + strict TypeScript (`5.9.3`) + Tailwind CSS (`4.3.5`) + Zod (`4.6.7`) + ESLint (`10.16.0`) + Vitest (`5.1.2`) + Playwright (`1.65.2`) + `@axe-core/playwright` (`4.14.1`), with committed `package-lock.json`.
- [x] Configured strict MV3 manifest (`minimum_chrome_version: "120"`, `["activeTab", "scripting", "storage", "sidePanel"]`, strict CSP), PNG icons (`src/public/icon/*.png`), Service Worker routing, React-free `/connectivity.js`, Side Panel, and 7-route Dashboard shell.
- [x] Independent OpenAI Codex Review ([PHASE_1_CODEX_REVIEW.md](docs/reviews/PHASE_1_CODEX_REVIEW.md)): returned **CHANGES REQUIRED** (`CX-P1-01`–`CX-P1-07`) + Phase 2 vault design refinements.

### Phase 1.1 Security Hardening & Defect Repair (Completed 2026-12-10)
- [x] **`CX-P1-01` (High):** Implemented fail-closed, mutex-deduplicated `ensureTrustedStorageAccessLevels()` requiring both `storage.local.setAccessLevel` and `storage.session.setAccessLevel`, gated protected storage operations behind `assertProtectedStorageReady()` / `STORAGE_ISOLATION_FAILED`, routed theme reads/writes through SW, and ensured `PrivacySnapshot` reports exact isolation state (`FIXED — PENDING INDEPENDENT RETEST`).
- [x] **`CX-P1-02` (High):** Bound connectivity handshakes to `{ operationId, nonce, tabId, frameId: 0, documentId, expectedOrigin, expiresAt }` (`InjectionResult.documentId` + `MessageSender.documentId`), targeted `tabs.sendMessage` by `{ frameId: 0, documentId }`, added `5,000 ms` deadline timeout, and enforced one-time ACK consumption (`FIXED — PENDING INDEPENDENT RETEST`).
- [x] **`CX-P1-03` (Medium):** Replaced shared singleton session slots with bounded per-operation map (`MAX_PENDING_OPERATIONS = 24`) and per-tab connection map serialized via mutex, plus per-tab supersede cancellation and Side Panel `requestSeqRef` stale-response protection (`FIXED — PENDING INDEPENDENT RETEST`).
- [x] **`CX-P1-04` (Medium):** Extracted `src/background/lifecycle.ts` (`handleTabUpdated`, `handleTabRemoved`) invalidating document connectivity on navigation/SPA URL change/reload/close while preserving same-origin `activeTab` authorization, plus `PAFA_PROBE_LIVENESS` validation in `computeTabStatus()` (`FIXED — PENDING INDEPENDENT RETEST`).
- [x] **`CX-P1-05` (Medium):** Restricted `classifyMessageSender()` strictly to `/sidepanel.html` (`sidepanel`) and `/dashboard.html` (`dashboard`) with per-role message allowlists, `.strict()` Zod schemas, strict `DashboardRouteSchema` enum, and `isTrustedBackgroundSender()` validation (`FIXED — PENDING INDEPENDENT RETEST`).
- [x] **`CX-P1-06` (Low):** Removed silent `.catch()` on `sidePanel.open()` (`handleActionClicked` records dismissible `SIDEPANEL_OPEN_FAILED` diagnostics) and added inline recovery alerts for failed `PAFA_OPEN_DASHBOARD` calls (`FIXED — PENDING INDEPENDENT RETEST`).
- [x] **`CX-P1-07` (Low):** Replaced store URL prefix checks with exact hostname & path segment validation in `evaluateUrlScriptability()` (`FIXED — PENDING INDEPENDENT RETEST`).
- [x] Updated `SECURITY.md` §3 and `DECISIONS.md` (`ADR-009`–`ADR-011`) specifying NFKC passphrase encoding, PBKDF2-SHA256 >= 600k iterations, 32-byte salt, KEK/DEK wrapping with AAD, unique 12-byte IVs, canonical record AAD, SW restart / cross-window lock sync, and atomic IndexedDB transactions (spec only; Phase 2 not started).
- [x] Added comprehensive unit tests (32 tests across 6 suites) & expanded Playwright E2E suite (4/4 passed, including isolated content-script `chrome.storage` denial probe & same-origin navigation invalidation) + removed `transition-colors` mid-transition contrast hazard detected by `axe-core`.
- [x] Created [PHASE_1_1_REPAIR_REPORT.md](docs/reviews/PHASE_1_1_REPAIR_REPORT.md) and synchronized project documentation.

---

## 2. Pending Tasks (Phase 2 Authorization Gate)

- [x] **Targeted Independent Retest (OpenAI Codex):** [CHANGES REQUIRED](docs/reviews/PHASE_1_1_CODEX_RETEST.md). Storage and URL restriction fixes verified. An older check overwrote a newer result, and tab switching during a check disabled both panel controls. See `BUG_REPORT.md` for per-finding status.
- [x] **Phase 1.1 follow-up implemented in Phase 1.2:** Correct result publication ordering and panel busy-state ownership, retest the remaining handshake, sender and launch findings, and resolve the vault design requirements recorded in the retest.
- [ ] **Manual Retail Browser Smoke Check (`MANUAL VERIFICATION REQUIRED`):** Load unmodified `.output/chrome-mv3` & `.output/edge-mv3` in isolated retail Chrome/Edge profiles to verify native toolbar icon click -> Side Panel drawer -> `activeTab` Check Connection -> same-origin/cross-origin navigation -> tab switch/close -> restricted URL handling.
- [ ] **Phase 2 (Not Started — Requires Approval):** Encrypted IndexedDB vault (`idb` + Web Crypto AES-256-GCM + calibrated PBKDF2-SHA256 Passphrase Mode), Multi-Profile CRUD, Answer Bank, PDF (`pdfjs-dist`) & DOCX (`mammoth`) local résumé import + Staging Review.

---

## 3. Historical Phase 1.1 State (2026-12-10)

- **Environment:** Windows 11, Node `v24.14.1`, npm `11.11.0`, Python `3.14.3`, Chromium `159.0.8154.6`.
- **Builds:** `.output/chrome-mv3` and `.output/edge-mv3` built cleanly (`557.46 kB` each), identical least-privilege manifests (`activeTab`, `scripting`, `storage`, `sidePanel`).
- **Tests:** `typecheck` PASS, `lint` PASS, `test:unit` 6 files / 32 tests PASS, `test:e2e` 4/4 tests PASS (`0` axe-core violations), `npm.cmd audit --audit-level=moderate` 0 vulnerabilities.
