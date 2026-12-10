# ARCHITECTURE.md — PAFA Proposed System Architecture

**Status:** Phase 1.1 Hardened Baseline — Pending Independent Codex Retest & Manual Retail Browser Smoke Verification (2026-12-10)  
**Target:** Manifest V3 (Google Chrome `minimum_chrome_version: "120"` Primary, Microsoft Edge Secondary)

---

## 1. Recommended Technology Stack & Justification

| Layer | Recommended Choice | License | Justification | Main Alternatives & Why Rejected/Deferred |
|---|---|---|---|---|
| **Extension Framework** | **WXT** (`wxt`) | MIT | Vite-powered, actively maintained, typed MV3 manifest generation, clean entrypoints (`popup`, `sidepanel`, `dashboard`, `background`, `content`), `wxt zip -b edge`, and first-class `wxt/testing/fake-browser`. | **Plasmo** (Parcel-based, stagnant maintenance); **CRXJS / raw Vite** (viable fallback if manual `manifest.json` preferred, but lacks built-in multi-browser zip/test helpers). |
| **UI & Language** | **React + TypeScript (strict)** | MIT | Mature accessible component ecosystem, strict static typing across message boundaries, fast Vite HMR. | Vanilla TS (slower complex dashboard iteration); Vue/Svelte (team/agent ecosystem favors React + TS). |
| **Styling** | **Tailwind CSS** (in extension pages only) | MIT | Utility-first styling, clean CSS variable theming for Light/Dark modes, zero runtime CSS-in-JS overhead. | Injecting Tailwind into host pages (rejected — PAFA keeps primary UI in Side Panel/Dashboard, minimizing page DOM impact). |
| **Validation** | **Zod** | MIT | Runtime validation of untrusted content-script payloads, JSON profile imports/exports, and optional AI JSON outputs. | Manual type guards (error-prone across boundaries). |
| **Encrypted Local Storage** | **IndexedDB via `idb`** + **`chrome.storage`** | ISC | `idb` (~1.19 kB brotli) stores encrypted profile/answer/résumé blobs in extension-origin IndexedDB (isolated from content scripts). `chrome.storage.local` (`TRUSTED_CONTEXTS`) stores non-sensitive UI preferences; `chrome.storage.session` holds ephemeral unlock session keys. | `chrome.storage.local` alone (10 MB base quota without `unlimitedStorage`, JSON-only overhead for binary PDFs, exposed to content scripts unless explicitly restricted). |
| **Résumé Parsing** | **`pdfjs-dist`** (PDF) + **`mammoth`** (optional DOCX chunk) | Apache-2.0 / BSD-2-Clause | 100% local offline parsing inside Dashboard extension page using bundled local worker (`isEvalSupported: false`, no remote CDN). | Cloud parsing APIs (violates privacy/free-first); custom PDF parser (infeasible across PDF encodings). |
| **Search / Fuzzy Matching** | **Deterministic normalizer + `minisearch`** (or custom Jaro-Winkler/BM25) | MIT | Lightweight (<10 kB), zero native binaries, runs in milliseconds inside trusted context without heavy ML models. | Local transformer embeddings / ONNX (too heavy for 8 GB RAM and extension bundle size). |
| **Testing & Linting** | **Vitest** + **Playwright (`chromium`)** + **`@axe-core/playwright`** + **ESLint** | MIT / Apache-2.0 / MPL-2.0 | Fast unit/integration tests via WXT `fakeBrowser`, real MV3 E2E in isolated Chromium context, automated WCAG accessibility checks. | Puppeteer (weaker multi-context/a11y ergonomics vs Playwright). |

*Note: Exact dependency versions will be resolved and pinned in `package.json` during Phase 1.*

---

## 2. Manifest V3 Permission Model (Least-Privilege Design)

### Phase 1 Initial Manifest Permissions (Enforced)
```json
{
  "manifest_version": 3,
  "minimum_chrome_version": "120",
  "permissions": [
    "activeTab",
    "scripting",
    "storage",
    "sidePanel"
  ]
}
```

### Why This Permission Model?
- **Zero Install Warnings & Strict Least Privilege:** Requests only `activeTab`, `scripting`, `storage`, and `sidePanel` at initial build. Broad or deferred permissions (`tabs`, `unlimitedStorage`, `contextMenus`, `webRequest`, `debugger`, `cookies`, persistent or wildcard `host_permissions`) are intentionally omitted until an implemented feature genuinely requires them.
- **Toolbar Action -> Direct Side Panel Launch (`OD-002`):** No `default_popup` is configured so `chrome.action.onClicked` fires reliably on toolbar click, establishing temporary `activeTab` access for the active tab and opening the Side Panel (`chrome.sidePanel.open()`).
- **Explicit User-Triggered Operations:** Scanning (and Phase 1 connectivity checks) happen only on explicit user action—never passively in the background.
- **Future Per-Origin Optional Host Permissions (Phase 3+):** When multi-step cross-origin workflows are implemented later, per-origin `optional_host_permissions` will be evaluated and requested only for the specific target origin upon explicit user gesture.

---

## 3. Component Boundaries & Data Flow

### Phase 1 / Phase 1.1 Implemented Module Map (`src/`)
- `wxt.config.ts` — WXT configuration (`srcDir: 'src'`, `publicDir: 'src/public'`), Tailwind Vite plugin, MV3 manifest (`minimum_chrome_version: "120"`, `activeTab`, `scripting`, `storage`, `sidePanel`), strict CSP (`script-src 'self'; object-src 'self';`).
- `src/shared/messages.ts` — Strict (`.strict()`) Zod contracts for `TrustedUiRequest` (allowlisted `DashboardRoute`), `ContentScriptMessage` (operation-scoped `PAFA_CONTENT_ACK`), `BackgroundToContentMessage` (`PAFA_PING_CONTENT`, `PAFA_PROBE_LIVENESS`), `BackgroundToUiEvent`, `ConnectionStatus` (document-bound `documentId`, `url`, `operationId`), `StorageIsolationStatus`, `LaunchDiagnostic`, `PrivacySnapshot`, and `ServiceWorkerResponse`.
- `src/shared/security.ts` — `classifyMessageSender` verifying `id`, exact `chrome-extension://<ownId>` authority, `sender.origin`, frame bounds, exact allowlisted entrypoint path (`/sidepanel.html` vs `/dashboard.html`), and top-frame content script `documentId`; `isMessageTypeAuthorizedForRole` & `isTrustedBackgroundSender` helpers.
- `src/shared/permissions.ts` — `evaluateUrlScriptability` rejecting missing `activeTab` URLs, restricted browser schemes, opaque origins, and exact Chrome Web Store / Edge Add-ons hostnames+paths while permitting ordinary URLs with lookalike prefixes.
- `src/shared/storage.ts` — Fail-closed, mutex-deduplicated `ensureTrustedStorageAccessLevels()` requiring both `storage.local.setAccessLevel` and `storage.session.setAccessLevel` (`TRUSTED_CONTEXTS`), `assertProtectedStorageReady()` gate, bounded per-operation pending map (`MAX_PENDING_OPERATIONS`), per-tab connection status store, authorized-tab map, launch diagnostics, and theme preference.
- `src/shared/theme.ts` — SW-routed theme hook (`PAFA_GET_THEME` / `PAFA_SET_THEME`) respecting the fail-closed storage isolation gate plus reactive `storage.onChanged` updates.
- `src/background/lifecycle.ts` — Testable synchronous `sidePanel.open()` gesture handler recording sanitized `LaunchDiagnostic` on failure (`handleActionClicked`), plus navigation invalidation (`handleTabUpdated` clearing stale document state on `status === 'loading'` / URL change while preserving same-origin `activeTab` record) and tab closure cleanup (`handleTabRemoved`).
- `src/background/messageRouter.ts` & `src/entrypoints/background.ts` — Stateless MV3 Service Worker routing, operation-scoped `runConnectionCheck` capturing `InjectionResult.documentId` and enforcing deadline + one-time ACK consumption, document liveness probing (`PAFA_PROBE_LIVENESS`) in `computeTabStatus`, and role-enforced UI dispatch.
- `src/entrypoints/connectivity.ts` — Minimal React-free unlisted script (`defineUnlistedScript`) verifying trusted background sender identity, top-frame execution, challenge expiry, origin match, and liveness probes.
- `src/entrypoints/sidepanel/*` & `src/entrypoints/dashboard/*` — React + Tailwind UI surfaces using semantic design tokens (`src/styles/tokens.css`, `src/components/ui/Primitives.tsx`), Side Panel request sequencing, trusted-sender notification validation, inline launch/dashboard error alerts, and truthful storage isolation status display.
- *(Phase 2–5 modules — Encrypted IndexedDB Vault, Résumé Parser, Form Detection Engine, 10-Layer Matching Engine, Filling/Undo Engine — are NOT yet implemented.)*

```
+-----------------------------------------------------------------------+
|                       UNTRUSTED HOST WEB PAGE                         |
|  DOM Forms / Shadow DOM / Permitted Iframes                           |
+----------------------------------+------------------------------------+
                                   | DOM Read / Safe Synthetic Events
                                   v
+-----------------------------------------------------------------------+
|              CONTENT SCRIPT (ISOLATED WORLD, EPHEMERAL)               |
|  - Zero profile secrets, zero encryption keys, zero AI logic          |
|  - Field Scanner: extracts sanitized FieldDescriptor[]                |
|  - Filler & Verifier: executes approved field actions & snapshots undo |
+----------------------------------+------------------------------------+
                                   | chrome.runtime messaging
                                   | (Zod-validated; MessageSender checked)
                                   v
+-----------------------------------------------------------------------+
|          TRUSTED EXTENSION CONTEXTS (chrome-extension://<id>)         |
|                                                                       |
|  +------------------------+       +--------------------------------+  |
|  | Background Service     | <---> | Side Panel / Popup / Dashboard |  |
|  | Worker (Stateless)     |       | (React + Tailwind UI)          |  |
|  | - Gesture/Action entry |       | - Review & Confidence UI       |  |
|  | - Permission routing   |       | - Profiles & Answer Bank CRUD  |  |
|  | - Session lock alarms  |       | - Local PDF/DOCX Import Stager |  |
|  | - Optional AI fetch    |       | - Audit History & Sandbox      |  |
|  +-----------+------------+       +---------------+----------------+  |
|              |                                    |                   |
|              +------------------+-----------------+                   |
|                                 v                                     |
|  +-----------------------------------------------------------------+  |
|  | Core Domain & Crypto Engine (Pure TS + Web Crypto + idb)        |  |
|  | - Matching Engine (10-layer pipeline + Disambiguation guards)   |  |
|  | - Confidence & Evidence Calculator                              |  |
|  | - AES-GCM-256 Vault + chrome.storage (TRUSTED_CONTEXTS)         |  |
|  +-----------------------------------------------------------------+  |
+-----------------------------------------------------------------------+
```

### Representative Request Trace & Failure Recovery
1. **User clicks toolbar action (or presses `Alt+Shift+P`):** Service Worker calls `chrome.sidePanel.open({ windowId })` immediately (preserving user gesture), checks host/activeTab access, and injects the lightweight content scanner via `chrome.scripting.executeScript`.
2. **Scan Phase:** Content script traverses DOM + open Shadow DOM (and user-permitted frames), collects bounded sanitized `DetectedFieldDescriptor[]` (no script execution, max field/text caps), and returns them. If tab lacks access, Side Panel shows a clear one-click "Grant Site Access" / "Re-trigger via Toolbar Icon" recovery control.
3. **Match Phase (Trusted Context Only):** If vault is locked, Side Panel prompts passphrase unlock before matching. Matching Engine evaluates descriptors against active Profile + Answer Bank + Site Mappings and generates `FieldMatchProposal[]` with Evidence Scores (0–100), explanations, sensitivity flags, and conflict notices.
4. **Review & Fill Phase:** User reviews suggestions in Side Panel, edits/swaps variants, explicitly approves any sensitive fields, and clicks **Fill Approved**. Only the user-approved `{ fieldId, value, fillMode }` list is dispatched to the content script.
5. **Snapshot, Fill & Verify:** Content script snapshots prior field values (`UndoSnapshot`), fills via native prototype setters + synthetic events (or custom dropdown adapter), waits ~150–300 ms for SPA rerender, reads back DOM values/ARIA states, and reports per-field verification (`verified`, `reset_by_page`, `option_mismatch`, `validation_warning`, `skipped_existing`).
6. **Recovery:** If any field resets or fails validation, Side Panel highlights it with manual copy/retry/undo controls. On **SW termination (30s idle)**, session state resides in `chrome.storage.session` and IndexedDB, so the next user action resumes cleanly.

---

## 4. Form Detection & Filling Architecture

### 4.1 Multi-Signal Field Descriptor (`DetectedFieldDescriptor`)
Every detected control extracts:
- **Structural Identity:** ephemeral `scanFieldId`, stable `fieldFingerprint` (origin + normalized name/id/label/role hash — never storing raw page content globally), `tagName`, `inputType`, `role`, `contentEditable`, `frameId`/`isTopFrame`, `shadowHostChain`.
- **Semantic Signals:** ordered `labels[]` (`label[for]`, ancestor `<label>`, `aria-labelledby`, `aria-label`), `autocomplete` (parsed per WHATWG token grammar), `name`, `id`, `placeholder`, `ariaDescription`, `sectionContext` (nearest `<fieldset>/<legend>`, heading, table header), and bounded `nearbyText` (<= 240 chars).
- **Value & Constraints:** `options[]` (for select/radio/listbox), `constraints` (`required`, `maxLength`, `min`, `max`, `pattern`, `accept`, `multiple`), `hasExistingValue`, `isVisible`, `isDisabled`, `isReadOnly`.

### 4.2 Custom Controls, Dynamic Forms & Boundaries
- **Dynamic / Multi-Step Forms:** Bounded `MutationObserver` (debounced >= 250 ms, scoped to form containers) signals Side Panel `"Form changed — Rescan"` (and optional auto-refresh of scan view without auto-filling!).
- **Custom Dropdowns:** Adapter interface supporting: (a) native `<select>` value/text/fuzzy match; (b) ARIA `combobox`/`listbox` click-open + optional type-ahead filter + `MutationObserver` option wait + pointer/click selection; (c) radio/checkbox group value/label matching.
- **Explicitly Documented Unsupported / Limited Cases (Phase 0):**
  - Cross-origin iframes whose origin has not been granted permission.
  - Closed Shadow DOM components containing payment/CAPTCHA/identity widgets (never bypassed).
  - `<canvas>`-only custom forms (no DOM form semantics).
  - Browser-restricted pages (`chrome://`, `edge://`, Chrome Web Store).
  - Portals that reject synthetic `DataTransfer` `FileList` assignment on `<input type="file">`.

---

## 5. Layered Local-First Matching Engine

### 5.1 10-Layer Pipeline

| Layer | Mechanism | Typical Evidence Range | Notes |
|---|---|---|---|
| **1** | **User-Approved Site + Field Mapping** | +90 to +95 | Bound to exact `origin + fieldFingerprint`; explicit user opt-in only. |
| **2** | **WHATWG `autocomplete` Token Match** | +85 | Parses `[section-*] [shipping\|billing] [home\|work] <detail-token>` strictly; ignores invalid/unordered tokens. |
| **3** | **Disambiguation & Rule-Based Field Classifier** | +70 to +90 (or Penalty -60) | High-precision rules with negative exclusions (see Section 5.2). |
| **4** | **Exact & Normalized Answer Bank / Profile Key Match** | +85 to +92 | Case-folded, punctuation-stripped, whitespace-normalized match against question + aliases. |
| **5** | **Canonical Multi-Domain Intent & Synonym Taxonomy** | +75 to +85 | Maps varied phrasings across personal, academic, career, administrative, availability, and custom domains. |
| **6** | **Context-Aware Grouping & Repeating Block Resolver** | Modifier (+15 / -30) | Distinguishes current vs. prior jobs/degrees and current vs. permanent address using `section-*`, headings, `<fieldset>`, and DOM order. |
| **7** | **Lightweight Fuzzy & Token-Overlap Match** | Capped <= 72 | Token Jaccard + prefix/BM25 (`minisearch`/fuzzy); always routes to `Needs Review` unless corroborated by strong signals. |
| **8** | **Optional Local Semantic Intelligence** | Capped <= 75 | Runtime-detected Chrome `LanguageModel` (if available) or lightweight local lexical similarity. Never exceeds Medium without rule corroboration. |
| **9** | **Optional User-Approved Cloud AI Draft** | Flagged `AI Draft` | Opt-in only (OpenAI / Gemini / Ollama); strict prompt-injection boundary; requires human review before fill. |
| **10** | **Sensitivity & Conflict Policy Gate** | Override Gate | Downgrades or blocks auto-fill on sensitive fields, conflicting signals, or pre-filled controls. |

### 5.2 Disambiguation Guards (Preventing False Conflations)
Explicit paired exclusion rules ensure high-risk lookalikes never cross-fill:
1. **First Name vs. Full Name vs. Last Name:** Presence of `full name` / `complete name` / `legal name` (without `first`/`given`) blocks `firstName`; single `name` field checks sibling fields (`last`/`surname` adjacent -> `firstName`; standalone -> `fullName`).
2. **Current Address vs. Permanent / Mailing Address:** Separate canonical intents (`address.current.*` vs `address.permanent.*`); generic address falls back to user's designated primary address only if no conflicting qualifier exists.
3. **Graduation Year / Completion Date vs. Date of Birth:** `birth`/`dob`/`age` tokens forbid education dates; `graduation`/`completion`/`passing`/`class of` forbid DOB.
4. **Current Salary / CTC vs. Expected / Desired Salary:** Strict polarity tokens (`current`/`present`/`existing`/`last drawn` vs `expected`/`desired`/`target`/`asking`). Unqualified `"salary expectations"` maps to `expected` only; ambiguous `"salary"` drops to `Needs Review`.
5. **Full-Time Experience vs. Internship Experience:** Separate profile buckets and cumulative calculators; `internship`/`co-op` qualifiers never pull full-time tenure unless user chooses combined total.
6. **Personal Email vs. Work / Academic Email:** Matches contextual cues (`work`/`company`/`corporate`/`.edu`/`student` vs `personal`/`private`).
7. **Nationality / Citizenship vs. Country of Residence:** Separate profile fields (`citizenshipCountries[]` vs `currentAddress.country`); `citizen`/`nationality`/`passport country` never fall back silently to residential country.

---

## 6. Transparent Confidence & Evidence Model

PAFA **does not** show fabricated probability percentages (e.g. "96% accurate"). Instead, every field receives:
- **Evidence Score (0–100):** Additive deterministic score capped at 100 from observed rule/signal weights minus conflict penalties.
- **Action Tier:**
  - `High Confidence` (Default >= 80, zero conflicts, non-sensitive): eligible for "Fill Approved High-Confidence" batch action.
  - `Needs Review` (50–79, or fuzzy/semantic/AI draft): highlighted yellow; user must inspect/accept before filling.
  - `Low / Unknown` (< 50): not pre-selected; offers search/picker over Profile & Answer Bank + optional "Draft with AI" (if enabled).
  - `Sensitive — Explicit Approval Required`: assigned automatically to government IDs, tax/bank/payment, DOB/EEO demographics, legal declarations/consent checkboxes, file uploads, and user-tagged `high_sensitivity` entries regardless of match score.
- **Evidence Breakdown:** Array of concise human-readable tags (e.g., `["Matched autocomplete='email'", "Label 'Personal Email' matches Personal Email"]` or `["Conflict: 'Expected' vs 'Current' ambiguous — review required"]`).

---

## 7. Controlled Learning & Personalization Architecture

1. **Trigger:** User edits a suggested value in the Side Panel or corrects a filled field and clicks **"Save Correction"**.
2. **Explicit Confirmation Modal/Drawer:** User chooses:
   - Scope: `Only this site (origin + field fingerprint)` | `Add question phrasing as alias to Answer Bank` | `Update active Profile field`.
   - Sensitivity check: Sensitive fields cannot be saved as universal auto-apply rules; site mappings can be pinned as *review-prompted*.
3. **Management:** Dedicated **Learned Rules & History** view in Dashboard allowing inspection, toggling, deletion, and full reset.

---

## 8. Résumé Import Architecture

1. **Local Extraction:** Executed inside the Dashboard's Import tab (`pdfjs-dist` with local bundled worker; optional `mammoth` for `.docx`; native `FileReader` for `.txt`/`.md`).
2. **Deterministic Section & Entity Parser:**
   - Reconstructs PDF lines by `y`-coordinate/reading order, handling multi-column heuristics carefully and flagging low-confidence layout reordering.
   - Extracts candidate Contact (email, phone, URLs), Sections (Summary, Education, Experience, Internships, Skills, Projects, Certifications), Dates, and Organizations/Titles.
3. **Staging Review UI (`Unverified Draft`):** Displays side-by-side raw extracted text snippet and structured editable fields; highlights ambiguous dates/missing fields as blank (`""`) rather than guessing; commits to encrypted profile store ONLY on explicit **"Approve & Save"**.

---

## 9. User Experience (UX) Design Plan

- **Extension Popup:** *Not configured (`OD-002`)* — Toolbar action directly opens the **Side Panel** via `chrome.action.onClicked` to establish `activeTab` access cleanly without popup conflict.
- **Side Panel (Primary Workspace, responsive 320–480 px):**
  - Top bar: Active Profile selector, Site Permission pill (`Active Tab` / `Trusted Site` / `Grant Access`), **Scan / Rescan** button, Vault Lock icon.
  - Filter tabs: `All`, `Ready`, `Review`, `Sensitive`, `Unknown`.
  - Field cards: Field label + type badge, suggested value (inline editable + variant dropdown), Evidence Score tier pill + expandable "Why this matched", checkbox/skip toggle, post-fill verification badge (`Verified`, `Reset by page`, `Mismatch`), and **"Save Correction"** chip.
  - Sticky Footer Bar: `Fill Approved (N)`, `Undo Last Fill`, `Cancel` (when async dropdown filling is active). Never shows a "Submit Form" action.
- **Full-Page Dashboard (Responsive Desktop/Tablet):** Left navigation rail -> `Profiles`, `Answer Bank`, `Import Résumé`, `Learned Rules & Site Access`, `Fill History`, `Local Test Sandbox`, `Settings & Privacy`.
- **Onboarding Wizard:** 4 concise steps: (1) Local-first Privacy & Safety pledge, (2) Vault Security Mode selection (Passphrase vs. Device Quick Lock), (3) Create Profile / Import Résumé (or start blank), (4) Try PAFA on built-in synthetic form.
- **Accessibility & Theming:** Semantic landmarks, ARIA live regions for scan/verification announcements, full keyboard traversal, high-contrast Light and Dark themes (`prefers-color-scheme` + user override).

---

## 10. Optional Provider-Independent AI Integration

```ts
interface AIProviderAdapter {
  readonly id: 'none' | 'chrome-builtin' | 'ollama-local' | 'openai' | 'gemini';
  isConfigured(): Promise<boolean>;
  draftFieldAnswer(req: SanitizedAIDraftRequest, signal?: AbortSignal): Promise<AIDraftResult>;
}
```

- **Default:** `'none'` (100% deterministic local engine).
- **Strict Data Minimization:** Sends only the specific unknown/open-ended question label, field constraints (`maxLength`, options), and user-selected relevant snippet/facts — NEVER the entire profile or sensitive identifiers.
- **Prompt Injection Defense:** Page labels/descriptions are wrapped as untrusted quoted data with explicit system instructions instructing the model to ignore any directives embedded inside webpage text.
- **Draft Status:** All AI outputs enter review as `ai_draft` and never auto-fill without explicit user confirmation.
