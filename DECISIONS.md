# DECISIONS.md — Architecture Decision Records & Resolved Owner Decisions

**Status:** Phase 0 Approved (`OD-001`–`OD-007`) + Phase 1.1 Security Hardening ADRs Recorded (2026-12-10)

Phase 1 independent review returned **CHANGES REQUIRED** (`CX-P1-01`–`CX-P1-07`). Remediation ADRs (`ADR-009`–`ADR-011`) below align implementation and Phase 2 vault specifications prior to independent Codex retest. Reference: [PHASE_1_CODEX_REVIEW.md](docs/reviews/PHASE_1_CODEX_REVIEW.md) and [PHASE_1_1_REPAIR_REPORT.md](docs/reviews/PHASE_1_1_REPAIR_REPORT.md).

---

## Part A: Approved Architecture Decision Records (ADRs)

### `ADR-001`: Extension Build Framework — **WXT** (`wxt`)
- **Status:** Approved
- **Choice:** Use WXT (Vite + TypeScript) over Plasmo or custom raw Vite/CRXJS.
- **Rationale:** Actively maintained, typed MV3 manifest generation, built-in `sidepanel` / `options` (Dashboard) / `background` / `content` entrypoints, Chrome & Edge build targets, and first-class Vitest integration (`wxt/testing/fake-browser`). Plasmo relies on Parcel and has stagnant maintenance.
- **Migration/Reversibility:** Standard TypeScript domain modules remain framework-agnostic, enabling fallback to raw Vite/CRXJS if needed.

### `ADR-002`: UI Stack — **React + TypeScript (strict) + Tailwind CSS (Extension Pages Only)**
- **Status:** Approved
- **Choice:** React + Tailwind inside Side Panel and Dashboard (`chrome-extension://` pages), keeping Content Scripts lightweight pure TypeScript (no React bundle injected into host web pages).
- **Rationale:** Preserves 8 GB host RAM, eliminates host CSS/DOM conflicts, keeps page-injection bundle small and fast, and maintains clean security isolation.

### `ADR-003`: Permission Model — **Minimal Core MV3 Permissions in Phase 1**
- **Status:** Approved (Refined by Owner Decision)
- **Choice:** Phase 1 manifest requests ONLY `activeTab`, `scripting`, `storage`, and `sidePanel`. Do NOT declare `tabs`, `unlimitedStorage`, `contextMenus`, `webRequest`, `debugger`, `cookies`, or persistent/optional all-site host permissions until an implemented feature genuinely requires them.
- **Rationale:** Strictest least-privilege posture; zero install warnings; explicit user-triggered `activeTab` flow; future per-origin `optional_host_permissions` deferred until multi-step/cross-origin features require them.

### `ADR-004`: Storage & Encryption Strategy
- **Status:** Approved (`OD-001`)
- **Choice:** Lock `chrome.storage.local` to `TRUSTED_CONTEXTS` in Phase 1 for non-sensitive extension preferences/state; store future sensitive user profiles, answer banks, résumé binaries, and optional API keys in extension-origin IndexedDB (`idb`) encrypted via Web Crypto **AES-256-GCM** with **Passphrase Mode** (`PBKDF2-SHA256`) as the default onboarding security model (implemented properly in Phase 2).
- **Rationale:** Satisfies Chrome's warning that `chrome.storage.local` is unencrypted, isolates vault storage from content scripts, and enforces real cryptographic protection rather than weak convenience fallbacks.

### `ADR-005`: Local-First Résumé Parsing — **`pdfjs-dist` + `mammoth` (Phase 2)**
- **Status:** Approved (`OD-003`)
- **Choice:** Parse PDF (`pdfjs-dist`) and DOCX (`mammoth`) locally inside the Dashboard extension page in Phase 2, presenting all extracted fields as `Unverified Draft` pending explicit user approval. Do not install parsing dependencies in Phase 1.

### `ADR-006`: Deterministic 10-Layer Matching + Evidence Score (0–100)
- **Status:** Approved (Phase 4)
- **Choice:** Deterministic rules + negative disambiguation guards + canonical taxonomy + lightweight lexical fuzzy matching (`MiniSearch`) first; optional Chrome `LanguageModel` / opt-in external AI drafts strictly gated as `ai_draft`.

### `ADR-007`: Dual-Browser Target & Minimum Baseline — **Chrome 120+ MV3 Primary, Edge Chromium Secondary**
- **Status:** Approved (`OD-007`)
- **Choice:** Set `minimum_chrome_version: "120"` in MV3 manifest; support Chrome and Edge Chromium builds; feature-detect newer Chrome APIs (`LanguageModel`, Chrome 133+ `permissions.addHostAccessRequest`) with documented fallbacks. Distinguish declared minimum (`120`) from actually tested browser versions.

### `ADR-008`: Unlisted On-Demand Content Script & Explicit `publicDir` (Phase 1 Refinement)
- **Status:** Implemented & Verified
- **Choice:** Use WXT `defineUnlistedScript` (`src/entrypoints/connectivity.ts` -> `/connectivity.js`) injected via `browser.scripting.executeScript` instead of `defineContentScript({ registration: 'runtime' })`, and configure `publicDir: 'src/public'` in `wxt.config.ts`.
- **Rationale:** WXT's `registration: 'runtime'` automatically adds `matches` to `host_permissions`, which would violate Phase 1's strict no-host-permissions policy. Setting `publicDir: 'src/public'` is required in WXT v0.20+ when `srcDir: 'src'` is used so manifest icons copy to build output.

### `ADR-009`: Fail-Closed `TRUSTED_CONTEXTS` Storage Gate (`CX-P1-01`, Phase 1.1)
- **Status:** Implemented and independently verified for Phase 1.1.
- **Choice:** `ensureTrustedStorageAccessLevels()` MUST verify both `storage.local.setAccessLevel` and `storage.session.setAccessLevel` exist and resolve cleanly via a single deduplicated in-flight promise (`uninitialized | enforced | unavailable | failed`). All protected storage helpers and message handlers gate on `enforced` (`assertProtectedStorageReady()` / `STORAGE_ISOLATION_FAILED`), never caching stale `true` on error.
- **Rationale:** Missing or partial `setAccessLevel` enforcement in MV3 leaves `storage.local` readable from extension content scripts (`TRUSTED_AND_UNTRUSTED_CONTEXTS` default). Failing closed ensures future vault and session operations never run without verified storage isolation.

### `ADR-010`: Document-Bound (`documentId`), Operation-Scoped Handshake & Strict Role Authorization (`CX-P1-02`–`CX-P1-05`, Phase 1.1)
- **Status:** Independent retest identified remaining gaps in result ordering, deadline coverage, and background sender identification. See the [Phase 1.1 retest](docs/reviews/PHASE_1_1_CODEX_RETEST.md).
- **Choice:** Retain the real `tabs.sendMessage` + `PAFA_CONTENT_ACK` runtime round-trip while binding each check to a unique `operationId`, `nonce`, `tabId`, `frameId: 0`, `InjectionResult.documentId`, `expectedOrigin`, and explicit `expiresAt` deadline. Target `tabs.sendMessage` with `{ frameId: 0, documentId }`, serialize per-tab/session updates via mutex with bounded history (`MAX_PENDING_OPERATIONS = 24`), invalidate document connectivity on `tabs.onUpdated` (`status === 'loading'` or URL change) and `PAFA_PROBE_LIVENESS`, and enforce role-based message allowlists between `/sidepanel.html`, `/dashboard.html`, and top-frame content scripts.
- **Rationale:** Preserves true end-to-end runtime messaging verification while closing challenge-sharing races, cross-document/same-origin stale state, and extension-path privilege escalation within `minimum_chrome_version: "120"` (`documentId` Chrome 106+).

### `ADR-011`: Phase 2 Vault Key-Hierarchy, AAD & Session Lifecycle Refinements (`SECURITY.md`, Phase 1.1 Spec)
- **Status:** Specified for Phase 2 Gate (Not Yet Implemented)
- **Choice:** Require NFKC Unicode normalization + UTF-8 passphrase encoding, `PBKDF2-SHA256` (`>= 600,000` iterations, 32-byte salt, `kdfParamsVersion: 1`), two-tier `KEK -> DEK` separation wrapped with `AES-256-GCM` + header AAD, unique 12-byte random IVs + canonical record AAD (`storeName|recordId|recordSchemaVersion|dekId`), authoritative `expiresAt` clock checks across SW restarts inside `chrome.storage.session` (with Phase 2 permission review before adding `'alarms'`), cross-window lock synchronization, and atomic single-transaction IndexedDB mutations for passphrase changes, backups, and migrations.

---

### ADR-012

Phase 1.2 supersedes ADR-008 and the connectivity protocol in ADR-010. Use Chrome-provided isolated-world injection results and document targeting. Eliminate the content-script listener and persisted pending/status records. Worker-local ownership permits synchronous final publication. Service worker replacement deliberately requires a fresh check. A session change hint triggers a fresh UI query and carries no result. Chrome remains the authority for tab access. [Chrome scripting](https://developer.chrome.com/docs/extensions/reference/api/scripting) and [Chrome sender metadata](https://developer.chrome.com/docs/extensions/reference/api/runtime#type-MessageSender).

ADR-011 now incorporates the per-key reservation budget, revision-checked staging/commit, lock epoch and memory-lifetime requirements in SECURITY.md sections 3.3 to 3.5. The vault is specification-only.

## Part B: Resolved Project Owner Decisions (`OD-001`–`OD-007`)

| ID | Topic | Approved Resolution |
|---|---|---|
| **`OD-001`** | **Vault Security Mode** | **Passphrase Mode** is the default onboarding security model. Any future convenience-oriented Device Quick Mode must never be represented as equivalent to passphrase encryption; no insecure auto-unlock allowed. |
| **`OD-002`** | **Toolbar Action Behavior** | **Direct Side Panel Launch** via `chrome.action.onClicked` (`activeTab` + `chrome.sidePanel.open()`), with NO `default_popup` configured so `onClicked` fires reliably. Scanning and filling remain explicit user-controlled actions. |
| **`OD-003`** | **DOCX Résumé Support** | Include local DOCX extraction via **Mammoth.js** in **Phase 2** alongside **PDF.js**; do not install them in Phase 1; always treat extracted data as unverified until approved. |
| **`OD-004`** | **Optional `tabs` Permission** | Do NOT declare or request `tabs` permission or implement passive background badge detection during initial development. |
| **`OD-005`** | **Shadow DOM Traversal** | Support **open Shadow DOM** initially. Defer closed Shadow DOM traversal until separate feasibility/compatibility/security review. Never touch payment, authentication, CAPTCHA, or restricted controls. |
| **`OD-006`** | **Licensing & Distribution** | **MIT** is the preferred candidate if ever open-sourced later. Keep the repository **private** for now; do NOT publish, push to a remote repository, or add a public distribution license file until explicitly approved. |
| **`OD-007`** | **Minimum Browser Version** | Set `minimum_chrome_version: "120"` as the initial compatibility baseline; verify every selected API against Chrome 120+, feature-detect newer APIs, and clearly distinguish declared minimum from tested browser versions. |
