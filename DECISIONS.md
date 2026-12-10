# DECISIONS.md — Architecture Decision Records & Resolved Owner Decisions

**Status:** Phase 0 Approved — Owner Decisions `OD-001`–`OD-007` Resolved (2026-12-10)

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

---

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
