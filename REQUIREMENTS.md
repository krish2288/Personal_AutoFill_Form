# REQUIREMENTS.md — Personal Auto Fill Assistance (PAFA)

**Status:** Phase 0 Approved (with `OD-001`–`OD-007` refinements) — Phase 1 Active  
**Target Platform:** Google Chrome (Primary, MV3, `minimum_chrome_version: "120"`) & Microsoft Edge (Secondary, Chromium MV3)  
**Architecture Model:** Local-first, privacy-focused, free-first browser extension (no mandatory backend)

---

## 1. Product Scope & Principles

1. **General-Purpose Form Intelligence:** Support diverse online forms (job portals, university/scholarship applications, government/administrative forms, healthcare/event registrations, vendor/freelance onboarding, surveys) without assuming users are software engineers or job seekers.
2. **Evidence-Based Honesty:** Never fabricate résumé details, qualifications, identity values, or statistical confidence probabilities.
3. **Human-in-the-Loop Control:** PAFA assists with detection, matching, review, filling, and verification; the user remains in full control of sensitive fields and final form submission.
4. **Offline & Free-First Core:** All core profile, résumé import, answer bank, detection, matching, filling, and undo features must operate fully locally without requiring paid AI credentials.

---

## 2. Functional Requirements

### 2.1 Personal Profile Management (`FR-PROF`)
- `FR-PROF-01`: Support multiple user profiles (e.g., Personal, Academic, Work/Domain variants) with an explicit active profile selector and profile switcher.
- `FR-PROF-02`: Support structured, domain-agnostic information categories:
  - Identity & Personal (legal name, preferred name, pronouns/title optional, DOB, nationality/citizenship, residency country — never hardcoded).
  - Contact (personal email, work/academic email, primary/secondary phone, preferred contact method).
  - Addresses (current residential address, permanent/mailing address, structured street/city/state/postal/country).
  - Education & Academic History (repeating entries: institution, degree/qualification, field of study, start/end/graduation date, GPA/grade, status).
  - Professional & Internship Experience (repeating entries separated by employment type: full-time, part-time, internship, contract, volunteer — title, organization, location, dates, summary).
  - Skills & Competencies (categorized tags/items — general + technical).
  - Projects & Publications / Portfolio (title, role, dates, summary, URL).
  - Certifications & Licenses (name, issuer, credential ID, issue/expiry dates).
  - Links (portfolio, LinkedIn, GitHub, GitLab, personal website, social/other).
  - Preferences & Availability (work authorization, relocation willingness, remote/hybrid/onsite, notice period, available start date, compensation expectations separated into current vs. expected with currency/period).
  - Custom User-Defined Fields (arbitrary labeled key-value or multiline entries organized into custom groups).
- `FR-PROF-03`: Support full CRUD (create, edit, duplicate, delete) on profiles and repeating sub-items.
- `FR-PROF-04`: Support JSON import/export of profiles and answer banks with schema validation, duplicate/conflict handling, and optional passphrase-encrypted export format.
- `FR-PROF-05`: Zero hardcoded personal data anywhere in source, defaults, or builds.

### 2.2 Résumé Import (`FR-RES`)
- `FR-RES-01`: Support local PDF résumé parsing (`pdfjs-dist`) without uploading files to external servers.
- `FR-RES-02`: Support plain text / Markdown import and evaluate local DOCX (`mammoth` BSD-2-Clause) extraction for structured text extraction.
- `FR-RES-03`: Present all extracted résumé data in a dedicated **Staging Review** screen marked `Unverified Draft` before merging into any profile.
- `FR-RES-04`: Allow field-by-field accept, edit, discard, or target-profile merge; never auto-commit unverified extractions and never invent missing fields.
- `FR-RES-05`: Detect and clearly report encrypted/password-protected PDFs, image-only/scanned PDFs (zero extractable text layer), corrupted files, oversized files, and unsupported formats.
- `FR-RES-06`: Optionally retain user-approved résumé file binary locally in encrypted IndexedDB solely for user-confirmed `<input type="file">` upload assistance.

### 2.3 Intelligent Answer Bank (`FR-ANS`)
- `FR-ANS-01`: Store reusable question-and-answer entries supporting short factual answers and long-form narrative drafts.
- `FR-ANS-02`: Support multiple **Answer Variants** per canonical question (e.g., concise vs. detailed, academic vs. industry, domain-specific).
- `FR-ANS-03`: Support **Question Aliases** (alternative phrasings), **Semantic Categories**, **Context Tags** (e.g., portal type, role/domain, company/org), and **User-Defined Matching Rules** (exact/substring/regex/domain constraints).
- `FR-ANS-04`: Mark entries with verification state (`approved`, `draft`, `ai_draft`) and sensitivity classification (`normal`, `restricted`, `high_sensitivity`).
- `FR-ANS-05`: Distinguish semantically distinct questions that share keywords (e.g., current vs. expected salary, internship vs. full-time experience, degree completed vs. highest qualification, personal vs. work email, relocation vs. remote preference).

### 2.4 Form Detection Engine (`FR-DET`)
- `FR-DET-01`: Detect standard HTML form controls (`input` text/email/tel/number/url/date/month/search/radio/checkbox/file, `textarea`, `select`) whether inside `<form>` tags or standalone SPA containers.
- `FR-DET-02`: Detect accessible custom controls (`role="textbox"`, `role="combobox"`, `role="listbox"`, `role="checkbox"`, `role="radio"`, `role="switch"`, `contenteditable="true"`).
- `FR-DET-03`: Detect dynamic fields, conditional sections, and multi-step forms using bounded `MutationObserver` + manual rescan triggers.
- `FR-DET-04`: Detect fields inside **open Shadow DOM** (`element.shadowRoot`) and **accessible same-origin / permitted iframes**. Closed Shadow DOM traversal is deferred pending dedicated feasibility/security review (`OD-005`), and protected payment, authentication, and CAPTCHA controls must never be accessed.
- `FR-DET-05`: Extract multi-signal field descriptors: `<label for>` / wrapping `<label>`, `aria-labelledby`, `aria-label`, `aria-describedby`, `name`, `id`, `placeholder`, `autocomplete`, nearby heading/`<fieldset>`/`<legend>` text, option labels, HTML validation constraints (`required`, `maxlength`, `pattern`, `accept`), and current non-empty value state.
- `FR-DET-06`: Explicitly detect and surface unsupported boundaries (cross-origin restricted iframes without frame permission, canvas-rendered forms, DRM/sandboxed frames, strict `chrome://` / store pages) without silent failures.

### 2.5 Intelligent Matching Engine (`FR-MAT`)
- `FR-MAT-01`: Implement a deterministic, layered local-first matching pipeline combining:
  1. User-approved site/field mappings
  2. Standard `autocomplete` tokens (WHATWG grammar compliant)
  3. Disambiguation & field-type rules
  4. Exact & normalized question/alias matching
  5. Canonical multi-domain synonym taxonomy
  6. Section/group context-aware resolution (repeating blocks, current vs. permanent)
  7. Lightweight local fuzzy matching
  8. Optional local semantic intelligence (Chrome Built-in `LanguageModel` / lightweight local lexical scoring)
  9. Optional user-approved external AI draft matching
- `FR-MAT-02`: Enforce negative disambiguation guards so lookalike fields (first vs. full name, current vs. permanent address, DOB vs. graduation year, current vs. expected salary, full-time vs. internship experience, personal vs. work email, nationality vs. country of residence) do not cross-contaminate.
- `FR-MAT-03`: Support optional AI draft generation for open-ended questions, clearly flagged as `AI Draft — Review Required`, without inventing user facts.

### 2.6 Confidence Scoring & Review System (`FR-CONF`)
- `FR-CONF-01`: Compute an explainable **Evidence Score (0–100)** derived strictly from concrete matching signals (not presented as calibrated probability).
- `FR-CONF-02`: Categorize suggestions into clear action tiers: `High Confidence`, `Needs Review (Medium)`, `Low / Unknown`, `Sensitive — Explicit Approval Required`, and `Conflict / Skip`.
- `FR-CONF-03`: Display exact human-readable matching reasons and matched profile/answer source for every suggestion.
- `FR-CONF-04`: Support configurable matching thresholds, manual answer overrides, variant selection, field skipping, and explicit per-field confirmation for sensitive fields.

### 2.7 Controlled Learning & Personalization (`FR-LRN`)
- `FR-LRN-01`: Detect user corrections (in Side Panel review or post-fill edits when active) and prompt the user to explicitly approve saving the correction.
- `FR-LRN-02`: Allow choosing learning scope when saving: **This Site Only**, **Question Alias for Answer Bank**, or **Profile Update**.
- `FR-LRN-03`: Maintain inspectable correction history with per-item delete, disable, and full reset controls.
- `FR-LRN-04`: Never silently learn sensitive fields (e.g., government IDs, financial data, consent choices) and never auto-promote a single site correction into a universal matching rule without user choice.

### 2.8 Form Filling, Verification & Undo (`FR-FILL`)
- `FR-FILL-01`: Populate native and framework-controlled inputs (React, Angular, Vue) via native prototype setters and standard synthetic events (`input`, `change`, `blur` as appropriate).
- `FR-FILL-02`: Support checkboxes, radio groups, native `<select>`, and accessible custom dropdowns (`combobox`/`listbox` click/type/option-select flows).
- `FR-FILL-03`: Support user-confirmed `<input type="file">` attachment from locally stored résumé binaries when browser/site permits, with clear fallback instructions when a site blocks synthetic `FileList` / `DataTransfer`.
- `FR-FILL-04`: Protect existing user-entered values by skipping non-empty fields unless explicitly toggled to overwrite.
- `FR-FILL-05`: Execute post-fill verification (immediate + delayed check after framework rerenders) verifying value retention, selected option text match, checkbox/radio state, and visible DOM validation errors (`aria-invalid` / error messages).
- `FR-FILL-06`: Maintain an in-session pre-fill snapshot allowing one-click **Undo Last Fill** (and per-field revert) for extension-modified fields.

### 2.9 User Control & Safety (`FR-SAFE`)
- `FR-SAFE-01`: Provide explicit user actions: Scan Form, Rescan, Review Matches, Fill Approved Matches, Fill Selected Fields, Skip Field, Edit Suggested Value, Save Correction, Undo Changes, Cancel Running Automation.
- `FR-SAFE-02`: **Prohibited Autonomous Actions:** Never submit forms automatically; never click final submit/apply/confirm buttons; never bypass CAPTCHAs, auth prompts, or access controls; never auto-check legal declarations, consent agreements, or financial commitments.

### 2.10 Optional AI Integration (`FR-AI`)
- `FR-AI-01`: Provide a provider-independent `AIProviderAdapter` supporting: Disabled (default local-only), Chrome Built-in `LanguageModel` (when available), Local HTTP endpoint (e.g., user-run Ollama on `localhost`), and optional user-supplied OpenAI / Gemini API credentials.
- `FR-AI-02`: Require explicit informed consent before transmitting any form question or minimized profile context to an external AI API; never transmit full profiles, credentials, or sensitive categories without per-category opt-in.

---

## 3. UI/UX Requirements (`FR-UI`)

- **Surfaces:** Browser Toolbar Action (direct Side Panel launch via `action.onClicked`, no conflicting `default_popup` per `OD-002`), Side Panel (primary form review/fill companion), Full-Page Dashboard (Profiles, Answer Bank, Résumé Import, History, Settings, Privacy & Security, Built-in Local Form Sandbox), Onboarding flow.
- **Usability:** Keyboard-navigable (WCAG 2.1 AA target), light/dark theme support (respecting OS preference + manual toggle), clear loading/empty/error/permission states, zero fake placeholder data.

---

## 4. Non-Functional Requirements (`NFR`)

- **Privacy & Storage (`NFR-SEC`):** Local-first encrypted storage (`Web Crypto AES-GCM-256` with Passphrase Mode default per `OD-001`), `TRUSTED_CONTEXTS` access restriction on `chrome.storage.local`, least-privilege MV3 permissions (`activeTab`, `scripting`, `storage`, `sidePanel` in Phase 1; opt-in per-origin `optional_host_permissions` deferred until required), strict XSS/CSP compliance, prompt-injection fencing for AI context.
- **Performance (`NFR-PERF`):** Content script lightweight footprint (no React runtime injected into host pages; idle memory minimal; DOM scanning batched/yielding without freezing host tabs on 8 GB RAM systems).
- **Compatibility (`NFR-COMPAT`):** Google Chrome (`minimum_chrome_version: "120"` declared baseline per `OD-007`, MV3) and Microsoft Edge Chromium MV3. Declared minimum baseline is tracked separately from actually tested browser versions.
- **Maintainability (`NFR-MAINT`):** TypeScript strict mode, modular separation of pure logic from Chrome APIs, comprehensive unit/integration/Playwright/a11y test suites.
