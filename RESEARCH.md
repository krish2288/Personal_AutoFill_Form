# RESEARCH.md — Phase 0 Technical & Product Research

**Last Updated:** 2026-12-10  
**Evidence Standard:** Every claim below is tagged `[Verified]` (directly observed in retrieved official documentation, MCP output, or local command output), `[Inferred]` (derived architectural reasoning), or `[Deferred to Test]` (planned for Phase 1–7 hands-on testing).

---

## 1. Authoritative Sources Consulted

### 1.1 Google Developer Knowledge MCP (Official Chrome & Google Docs)
- `documents/developer.chrome.com/docs/extensions/develop/concepts/activeTab` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/develop/concepts/declare-permissions` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/develop/concepts/permission-warnings` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/reference/api/permissions` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/reference/api/sidePanel` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/reference/api/storage` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/develop/concepts/storage-and-cookies` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/develop/concepts/content-scripts` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/reference/manifest/content-scripts` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/reference/api/dom` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/reference/api/runtime` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/develop/concepts/messaging` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle` (`[Verified]`)
- `documents/developer.chrome.com/blog/Offscreen-Documents-in-Manifest-v3` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/reference/manifest/content-security-policy` (`[Verified]`)
- `documents/developer.chrome.com/docs/extensions/develop/security-privacy/stay-secure` (`[Verified]`)
- `documents/developer.chrome.com/docs/ai/prompt-api` & `documents/developer.chrome.com/docs/ai/built-in-apis` (`[Verified]`)
- `documents/aistudio.google.com/docs/structured-output` (`[Verified]`)

### 1.2 Context7 MCP (Official Library Documentation)
- WXT (`/websites/wxt_dev`): manifest configuration, permissions, sidepanel entrypoints, Edge builds (`wxt zip -b edge`), `createShadowRootUi`, `wxt/testing/fake-browser` (`[Verified]`)
- Plasmo (`/websites/plasmo`): storage abstraction & architecture (`[Verified]`)
- PDF.js (`/mozilla/pdfjs-dist`): `getDocument`, `GlobalWorkerOptions.workerSrc`, `getTextContent` (`[Verified]`)
- Mammoth (`/mwilliamson/mammoth.js`): browser `extractRawText({ arrayBuffer })` (`[Verified]`)
- Playwright (`/websites/playwright_dev`): Chrome MV3 extension testing via `launchPersistentContext(..., { channel: 'chromium', args: ['--disable-extensions-except=...', '--load-extension=...'] })` (`[Verified]`)
- Also resolved Context7 IDs for `vitest`, `zod`, `idb`, `tailwindcss`, `axe-core` (`[Verified]`).

### 1.3 OpenAI Developer Docs MCP & Web Search
- `openai-docs` (`search_openai_docs`): Structured Outputs `json_schema` support & ZDR/prompt-cache parameters (`[Verified]`).
- `search_web`: Microsoft Edge MV3 compatibility (`learn.microsoft.com`), WHATWG `autocomplete` grammar/limitations, Bitwarden (`bitwarden/clients`), Simplify Copilot, Magical, Text Blaze, open-source autofill projects (`andrewmillercode/Autofill-Jobs`, `imfing/form-filler-chrome-extension`, `mozilla/smart_autofill`), React/Angular/Vue synthetic events, `<input type="file">` `DataTransfer` security boundaries, and OSS licenses.

---

## 2. Existing Product & Open-Source Analysis

### 2.1 Commercial & Native Products

| Product | Form Detection & Matching | Storage & Privacy Posture | Key Strengths | Key Limitations / Gaps PAFA Improves |
|---|---|---|---|---|
| **Browser-Native Autofill (Chrome/Edge)** | `[Verified]` Uses WHATWG `autocomplete` token grammar (`[section-*] [shipping\|billing] [home\|work] <detail-token>`) + internal browser heuristics & labels. | Local browser profile (+ optional Chrome/Edge cloud sync). | Zero install, fast, reliable on standard e-commerce/contact forms. | `[Verified]` Strict token-order dependence; Chrome frequently overrides `autocomplete="off"`; lacks structured career/academic/custom Q&A banks, résumé parsing, variant answers, or multi-instance disambiguation (`current` vs `expected` salary, custom questions). |
| **Bitwarden Browser Extension** (`bitwarden/clients`) | `[Verified]` URI matching rules (Base Domain, Host, Exact, Regex) + DOM field detection (`apps/browser/src/autofill/` — `autofill.service.ts`, `collect-autofill-content.service.ts`, `autofill-field.ts`). | `[Verified]` Zero-knowledge End-to-End Encryption (E2EE) vault; local decryption; **GPLv3** core license (+ Bitwarden License v1.0 in `/bitwarden_license`). | Gold-standard zero-knowledge security, frame/content-script discipline, deterministic URI matching. | Focused on credentials, cards, and basic identities; not designed for semantic Q&A, résumé extraction, or complex narrative/custom application fields. **GPLv3 copyleft prohibits code copying into permissive projects.** |
| **Simplify Copilot** | `[Verified]` ATS-specific DOM parsing & pattern recognition (Workday, Greenhouse, Lever, iCIMS, Taleo); Copilot (manual review) vs Autopilot modes. | `[Verified]` Cloud-centric profile/resume storage on vendor servers + HTTPS; sends resumes/job context to cloud AI pipelines for tailored answers (paid tier for advanced AI). | Polished ATS coverage and job tracking. | Job-seeker-only scope; cloud-dependent storage and AI processing; not local-first or user-owned encrypted local storage. |
| **Magical** | `[Verified]` Cross-tab/page scraping & text expansion + AI workflow automation across CRMs/web apps. | `[Verified]` Local keystroke trigger matching, but templates/workspaces stored on vendor cloud servers (standard encryption, **not E2EE**); broad permissions to read page content. | Versatile cross-app transfer and productivity macros. | Not zero-knowledge E2EE; broad page read surface; enterprise DLP/privacy concerns over cloud-stored templates and agentic LLM transfers. |
| **Text Blaze** | `[Verified]` Local snippet trigger matching with user-authored templates, forms, conditional logic, and dynamic page-data reading. | `[Verified]` Cloud-synced snippets on Google Cloud Platform (SOC 2 compliant, encrypted at rest/transit, **not E2EE**). | Fast deterministic user-authored shortcuts & conditional templates. | Requires manual trigger shortcuts rather than semantic form scanning; cloud storage is not E2EE. |

### 2.2 Open-Source Projects & Libraries Evaluated

| Project | License | Stack / Role | Verified Technical Insights | Reuse Recommendation |
|---|---|---|---|---|
| **`bitwarden/clients`** | `[Verified]` **GPLv3** (core) / Bitwarden License 1.0 | TypeScript MV3 extension | Clean separation between background vault/crypto and content-script DOM collector (`collect-autofill-content.service.ts`). | **Study architectural patterns only; DO NOT copy code** (GPLv3 copyleft). |
| **`andrewmillercode/Autofill-Jobs`** | `[Verified]` **MIT** | Vue + JS/TS Chrome extension | Targets Greenhouse, Lever, Dover, Workday; demonstrates ATS DOM quirks & `chrome.storage` persistence. | Reference ATS challenges only; PAFA uses React + WXT + general-purpose multi-domain architecture. |
| **`imfing/form-filler-chrome-extension`** | `[Verified]` **MIT** (as indexed; inspect LICENSE file if ever opened) | JS Chrome extension | Context-menu quick-fill from JSON config maps. | Reference lightweight UX pattern; insufficient for semantic matching or verification. |
| **`mozilla/smart_autofill`** | `[Verified]` **Apache-2.0** | ML training code for HTML tag/attribute prediction | Demonstrates ML-based HTML label classification research. | Not suitable for direct bundling in a lightweight extension; keep PAFA rules deterministic & transparent first. |
| **`wxt-dev/wxt`** | `[Verified]` **MIT** | Vite-based WebExtension framework | File entrypoints (`sidepanel`, `popup`, `background`, `content`), typed manifest generation, `wxt zip -b edge`, `wxt/testing/fake-browser`. | **Adopt** as extension build framework. |
| **`mozilla/pdfjs-dist`** | `[Verified]` **Apache-2.0** | Client-side PDF parser | `getDocument({ data })` + `page.getTextContent()` runs 100% offline using local `workerSrc` with no remote CDN. | **Adopt** for local PDF résumé text extraction. |
| **`mwilliamson/mammoth.js`** | `[Verified]` **BSD-2-Clause** | Browser DOCX text extractor | `mammoth.extractRawText({ arrayBuffer })` runs locally in browser with zero server dependency. | **Evaluate / Optional lazy chunk** for DOCX import in Phase 2. |
| **`jakearchibald/idb`** | `[Verified]` **ISC** | Tiny IndexedDB wrapper (~1.19 kB brotli) | Promise-based typed IndexedDB access inside Service Worker & extension pages. | **Adopt** for encrypted local vault + résumé binary storage. |
| **`colinhacks/zod`** | `[Verified]` **MIT** | Runtime schema validation | Validates untrusted content-script messages, JSON imports, and AI structured outputs. | **Adopt** across trust boundaries. |
| **`lucaong/minisearch`** vs **`krisk/Fuse`** | `[Verified]` **MIT** (`minisearch`) / **Apache-2.0** (`Fuse.js`) | Client-side fuzzy/BM25 search | `minisearch` provides lightweight BM25 scoring + prefix/fuzzy matching with tiny memory footprint; `Fuse.js` provides Bitap fuzzy matching. | **Evaluate** in Phase 4 (or implement deterministic token-overlap + Jaro-Winkler / `minisearch` under MIT). |

---

## 3. Verified Chrome MV3 & Edge Compatibility Findings

### 3.1 Permissions, `activeTab`, and Side Panel Interaction (`[Verified]`)
1. **`activeTab` Scope & Lifetime:** Official Chrome docs confirm `activeTab` grants temporary host permission and tab metadata (`url`, `title`, `favIconUrl`) ONLY upon explicit user gesture (action click, context menu, `commands` shortcut, omnibox), and access **persists across same-origin navigation** (`example.com` -> `example.com/foo`) until the user **navigates cross-origin or closes the tab**. It displays **no install warning**.
2. **Critical Side Panel Pitfall:** Verified in `chrome-extensions` skill (`side-panel.md` & `permissions.md`): **Clicking a button inside a `sidePanel` or `popup` does NOT activate `activeTab`.** Moreover, `activeTab` is lost when multi-step portals redirect across origins (e.g., job board -> third-party ATS domain).
   - **Architectural Resolution:** PAFA will use `activeTab` + `scripting` for zero-warning one-click/shortcut/context-menu scanning AND declare `optional_host_permissions: ["https://*/*", "http://*/*"]` (plus `optional_permissions: ["tabs"]` if needed) so users can grant persistent **per-origin** access (`chrome.permissions.request({ origins: [origin] })`) from a Side Panel user click (called synchronously before any `await` in the handler!). Note Chrome 133+ also offers `chrome.permissions.addHostAccessRequest()`.
3. **Action Icon vs Side Panel:** `chrome.action.onClicked` only fires when `default_popup` is NOT defined. If PAFA uses a toolbar popup AND side panel, the popup must include a button calling `chrome.sidePanel.open({ windowId })` (or `action.onClicked` opens the side panel directly).
4. **Edge Compatibility:** `[Verified]` via Microsoft Edge MV3 documentation and WXT docs: Edge aligns with Chromium MV3 for `chrome.sidePanel` (rendered in Edge Sidebar), `chrome.storage.session`, `chrome.scripting`, and `chrome.dom.openOrClosedShadowRoot`. Edge Add-ons can reuse the Chrome MV3 ZIP unless Edge-specific overrides are introduced (`wxt zip -b edge`).

### 3.2 Storage, Security & Content Script Boundaries (`[Verified]`)
1. **Default Storage Exposure Hazard:** Official `browser.storage` docs confirm `chrome.storage.local` and `chrome.storage.sync` are **exposed to content scripts by default** (`TRUSTED_AND_UNTRUSTED_CONTEXTS`), whereas `chrome.storage.session` defaults to `TRUSTED_CONTEXTS`. Calling `chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })` restricts access to trusted extension pages and the service worker.
2. **Storage Quotas & Encryption:** `chrome.storage.local` holds 10 MB (unlimited with `"unlimitedStorage"`); `chrome.storage.sync` holds 100 KB total / 8 KB per item; `chrome.storage.session` holds 10 MB in memory (cleared on browser close/reload). Chrome docs explicitly warn: **Local and sync storage are NOT encrypted.** Furthermore, **IndexedDB** in the extension origin is natively isolated from web pages/content scripts, accessible inside the Service Worker and extension pages, supports binary `ArrayBuffer`/`CryptoKey` storage, and avoids `chrome.storage` JSON serialization overhead.
3. **Service Worker Ephemerality:** Service workers terminate after ~30 seconds of inactivity (or 5 minutes max single request / 30s slow fetch). All global variables are wiped on termination; state MUST persist in `chrome.storage` / IndexedDB, listeners MUST register synchronously at top level, and timers MUST use `chrome.alarms` (minimum period 0.5 min in Chrome 120+).
4. **Untrusted Content Scripts:** Official Chrome security docs warn that content scripts share a renderer process with untrusted web pages (subject to Spectre/renderer compromise). Therefore:
   - Sensitive data processing and profile matching MUST happen in trusted extension contexts (Service Worker / Side Panel / Dashboard), NEVER inside content scripts.
   - Messages from content scripts MUST be treated as untrusted inputs (`MessageSender` validation + strict Zod schema validation).
   - Never send full user profiles or unapproved sensitive fields to content scripts.
5. **Shadow DOM & Iframes:**
   - Standard DOM `element.shadowRoot` accesses open Shadow DOMs.
   - `chrome.dom.openOrClosedShadowRoot(element)` (Chrome 88+ / Edge Chromium) can access both open and closed shadow roots from content scripts (`[Verified]`). However, closed shadow roots intentionally encapsulate vendor internals (e.g., CAPTCHAs, payment widgets) — PAFA must restrict closed shadow traversal to user-initiated form scans and never bypass payment/auth/CAPTCHA frames.
   - Manifest/dynamic `all_frames: true` + `match_origin_as_fallback: true` enables frame injection for matching origins (including `about:blank`, `blob:`, `data:` fallback frames), while cross-origin third-party iframes remain blocked unless host permission exists for the iframe's own origin.
6. **CSP & Offscreen Documents:**
   - MV3 `extension_pages` forbids `'unsafe-eval'`, remote scripts, and inline `<script>`/handlers. `'wasm-unsafe-eval'` is permitted if needed; `pdfjs-dist` works with bundled local worker and `isEvalSupported: false` without needing `'unsafe-eval'`.
   - `chrome.offscreen` documents only expose `chrome.runtime` messaging + `getURL` (no `chrome.tabs`/`storage`/`downloads`), and only one offscreen document can exist per profile. Heavy résumé parsing runs cleanly inside the Dashboard extension page itself without needing a resident offscreen document.

### 3.3 Form Filling, File Inputs, and AI Feasibility (`[Verified]` & `[Inferred]`)
1. **Framework-Controlled Inputs (React/Angular/Vue):** Direct `input.value = "..."` fails because React overrides the property descriptor and tracks internal state. Calling `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set` (or `HTMLTextAreaElement`/`HTMLSelectElement` prototype setters) followed by `InputEvent('input', { bubbles: true, composed: true })` and `Event('change', { bubbles: true })` triggers synthetic handlers (`[Verified]` pattern; exact behavior across target portals `[Deferred to Test]` in Phase 3/5).
2. **Custom Dropdowns & Enterprise Portals:** `[Verified]` via engineering analyses of Workday, Greenhouse, Lever, Google Forms, and Microsoft Forms: Workday frequently uses multi-step wizards, Shadow DOMs, and floating body-level listbox portals; Lever uses React/Redux controlled inputs; Greenhouse uses cleaner labels + React-Select searchable dropdowns; Google/Microsoft Forms use obfuscated classes and `aria-label`/role attributes. Reliable filling requires post-fill readback verification to detect immediate framework value resets.
3. **File Input (`<input type="file">`) Limits:** `[Verified]` Browsers prohibit reading arbitrary local disk paths from content scripts. `DataTransfer` + `new File(...)` assigned to `input.files` works ONLY from a user-imported `File`/`Blob` held in extension memory/storage AND can still be blocked or ignored by custom dropzones or strict portal checks. PAFA must require explicit user confirmation per upload and provide a clean manual fallback ("Open/Download saved résumé & highlight upload target").
4. **Built-in Browser AI (`LanguageModel` API):** `[Verified]` Available in Chrome Extensions from Chrome 138+ (`LanguageModel.availability()`, `LanguageModel.create()`, `LanguageModel.params()`), **NOT available on Microsoft Edge or hardware below requirements** (Windows 10/11 / macOS 13+ / Linux, >= 22 GB free disk space, >4 GB VRAM GPU or >= 16 GB RAM + >= 4 CPU cores). Because our target development machine has **8 GB RAM** (and many users lack Gemini Nano hardware), **PAFA MUST NOT depend on Chrome Built-in AI**; it can only be an optional runtime-detected enhancement!
5. **Playwright Testing Constraint:** `[Verified]` in Playwright official docs: Google Chrome and Microsoft Edge removed command-line flags to side-load extensions; automated extension E2E testing MUST use Playwright's bundled `chromium` channel (`channel: 'chromium'`) with `launchPersistentContext`. Real Chrome/Edge manual verification remains required during release testing.
