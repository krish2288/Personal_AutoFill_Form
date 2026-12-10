# PLAN.md — PAFA Phased Roadmap, Risk Assessment & Testing Plan

**Status:** Phase 0 Approved — **Phase 1 Active** (2026-12-10)

---

## 1. Development Milestones (Phases 0–9)

| Phase | Scope & Deliverables | Entry Gate | Exit Gate |
|---|---|---|---|
| **Phase 0** *(Current)* | Requirements, official docs & product research, feasibility & limitations, proposed stack/architecture/security/UX/test plan, Git hygiene, all core docs. | Empty/initial repo. | Owner reviews `REQUIREMENTS.md`, `ARCHITECTURE.md`, `DECISIONS.md` and approves Phase 1. |
| **Phase 1** | WXT + TS + React + Tailwind scaffolding, manifest MV3 permissions, SW skeleton + `setAccessLevel('TRUSTED_CONTEXTS')`, Zod message router, Vitest + Playwright (`chromium`) hello-world smoke test, ESLint/typecheck CI scripts. | Phase 0 approved + `OD-001`..`OD-005` resolved. | `npm.cmd run build`, `lint`, `typecheck`, `test:unit`, and Playwright unpacked-extension load pass cleanly. |
| **Phase 2** | Encrypted IndexedDB vault (`idb` + Web Crypto AES-GCM), Passphrase & Quick-Unlock modes, Multi-Profile CRUD, Answer Bank (variants/aliases/rules), Local PDF (`pdfjs-dist`) & optional DOCX (`mammoth`) résumé importer + Staging Review UI, JSON/encrypted export/import. | Phase 1 green. | Unit/integration tests for crypto, storage, schema validation, and synthetic PDF/DOCX extraction pass. |
| **Phase 3** | Content script Form Detection Engine: standard controls, ARIA custom controls, open Shadow DOM (+ evaluated `chrome.dom`), permitted frames, multi-signal `DetectedFieldDescriptor`, `MutationObserver` dynamic detection, unsupported-boundary detection. | Phase 2 green (or parallelizable pure DOM tests). | Synthetic fixture suite (HTML, React, Angular, Vue, multi-step, Shadow DOM, iframe) passes via Vitest + Playwright. |
| **Phase 4** | 10-layer Matching Engine, negative disambiguation guards, Evidence Score (0–100) + explanation generator, sensitivity gating, controlled learning & site-mapping persistence, optional AI adapter interface (`none` default + opt-in providers). | Phase 2 & 3 green. | Accuracy & disambiguation benchmark suite passes across adversarial lookalike questions. |
| **Phase 5** | Reliable Filling Engine (native setters, synthetic events, custom dropdowns, user-confirmed `<input type="file">`), two-stage post-fill verification, pre-fill protection, one-click Undo stack, cancel handling. | Phase 3 & 4 green. | Playwright E2E tests confirm React/Vue/Angular/custom dropdown retention, reset detection, and undo restoration. |
| **Phase 6** | Full UI/UX Integration: Popup, Side Panel review & correction workflow, Full-Page Dashboard, Onboarding wizard, built-in local Form Sandbox, Light/Dark themes, keyboard navigation & ARIA live regions. | Phase 2–5 green. | Full user journey E2E tests + `@axe-core/playwright` zero critical/serious violations across all extension pages. |
| **Phase 7** | Independent code review (OpenAI Codex / independent audit) & compatibility testing against synthetic fixtures modeled on Google Forms, Microsoft Forms, Workday, Greenhouse, Lever, and general portals + Edge Chromium build test. | Phase 6 green. | All compatibility gaps documented; critical review findings resolved. |
| **Phase 8** | Security audit (XSS, CSP, `MessageSender`, prompt injection, storage isolation, `npm.cmd audit`), RAM/latency performance profiling on 8 GB Windows host, regression suite, bug fixing. | Phase 7 green. | Zero open P0/P1 bugs in `BUG_REPORT.md`; verified performance within budget. |
| **Phase 9** | Production readiness gate: Chrome Web Store & Edge Add-ons ZIP builds (`wxt zip`, `wxt zip -b edge`), `CHROMEWEBSTORE.md` + permission justifications + privacy policy, installation docs, final verification pass. | Phase 8 green. | All release checklist gates passed and documented in `TEST_REPORT.md`. |

---

## 2. Phase 1 Implementation Tasks (Active)

Approved scope (`OD-001`–`OD-007` + refined minimal permissions):
1. Initialize `package.json`, `tsconfig.json` (strict), ESLint config, Tailwind CSS, and `wxt.config.ts` targeting MV3 (`minimum_chrome_version: "120"`), with Chrome & Edge build support and committed `package-lock.json`.
2. Configure strict Phase 1 manifest permissions ONLY: `activeTab`, `scripting`, `storage`, `sidePanel` (omit `tabs`, `unlimitedStorage`, `contextMenus`, `optional_host_permissions`), strict CSP, and direct Side Panel toolbar action (`action: {}` without `default_popup` per `OD-002`).
3. Generate original PNG extension icon assets (16, 32, 48, 128 px) and verify all referenced files exist.
4. Implement stateless Service Worker baseline: synchronous top-level listeners, `chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })`, `action.onClicked` -> `chrome.sidePanel.open()`, temporary active-tab handling, and Zod-validated message router with strict `MessageSender` verification.
5. Implement minimal React-free content script for genuine user-triggered connectivity checks (extracting document title/origin/readyState safely and handling restricted pages, navigation, injection errors, and SW restarts).
6. Implement initial **Side Panel** (branding, live website connection status, user-triggered Check Connection, permission/error guidance, Dashboard link, explicit "Not yet implemented" placeholders) and **Dashboard** routes (`Overview`, `Profiles`, `Résumé`, `Answer Bank`, `History`, `Settings`, `Privacy & Security`) with reusable design tokens, keyboard accessibility, and Light/Dark theme foundations.
7. Configure Vitest (`wxt/testing/fake-browser`), Playwright (`channel: 'chromium'` unpacked MV3 E2E), and `@axe-core/playwright` accessibility smoke tests, execute all checks, and record observed results in `TEST_REPORT.md`.

---

## 3. Risk Assessment Matrix

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| **R-01** | **Side Panel `activeTab` Gesture Trap:** Side panel button clicks do not grant `activeTab`, and cross-origin ATS redirects revoke `activeTab`. | High | High | Dual workflow: action/shortcut/menu triggers `activeTab` scan immediately; Side Panel provides synchronous one-click `chrome.permissions.request` per-origin grant for seamless multi-step usage. |
| **R-02** | **Hostile / Complex Portal DOMs (Workday, Lever, Custom Dropdowns):** Floating portals, Shadow DOMs, obfuscated classes, and SPA state resets break naive value assignment. | High | High | Native prototype setters + synthetic event pipeline + `MutationObserver` + custom dropdown adapter + mandatory post-fill readback verification + manual copy fallback. |
| **R-03** | **PDF Résumé Parsing Errors:** Multi-column PDFs or scanned image-only PDFs scramble reading order or yield zero text. | High | Medium | Bounding-box / `y`-coordinate line clustering, explicit detection of zero-text scanned PDFs, mandatory Staging Review screen (`Unverified Draft`) before saving anything. |
| **R-04** | **Service Worker 30s Idle Termination:** Long operations or in-memory variables vanish silently. | High | High | Zero reliance on SW globals; persist state in `chrome.storage.session` / IndexedDB; keep heavy PDF parsing in Dashboard extension page; use `chrome.alarms`. |
| **R-05** | **Accidental Sensitive Disclosure / Wrong Match:** Conflating `current` vs `expected` salary or `first` vs `full` name, or sending PII to external AI. | Medium | Critical | Negative disambiguation guards, `high_sensitivity` mandatory confirmation gate, never auto-submit, and opt-in field-minimized AI prompts with injection fencing. |
| **R-06** | **File Input Security Blocking:** Target portals block programmatic `DataTransfer` `FileList` assignment. | Medium | Medium | Explicit confirmation flow + graceful fallback guiding manual attach from saved résumé. |
| **R-07** | **8 GB RAM / Windows Host Constraints:** Multiple Chromium instances + heavy bundles slow dev/testing. | Medium | Medium | Keep content script React-free & tiny; avoid local transformer models; close Playwright contexts immediately after each suite; use `npm.cmd`/`npx.cmd`. |
| **R-08** | **Playwright vs Retail Chrome/Edge Divergence:** Chrome/Edge block CLI side-loading flags, so Playwright runs on bundled Chromium. | High | Medium | Automated E2E on Playwright `chromium` channel + scheduled manual smoke verification on retail Chrome and Edge in Phases 7 & 9. |

---

## 4. Testing Strategy Summary

- **Unit Tests (Vitest + `wxt/testing/fake-browser`):** Crypto (PBKDF2/AES-GCM), Zod schemas, matching layers, disambiguation pairs, Evidence Score math, résumé heuristic parser, `chrome.storage` wrapper.
- **Integration Tests (Vitest + jsdom/happy-dom):** Field descriptor extraction, React/Vue/Angular simulated input/setter events, message sender rejection on malformed/untrusted payloads.
- **Browser E2E & Extension Lifecycle (Playwright `channel: 'chromium'`):** Unpacked MV3 install, SW restart resilience, `activeTab` vs `optional_host_permissions`, Side Panel review -> fill -> verify -> undo, local sandbox portals modeled after HTML, React, Angular, Google Forms, Microsoft Forms, Greenhouse, Lever, and Workday patterns (synthetic data only; zero live external submissions).
- **Accessibility & Security Checks:** `@axe-core/playwright` WCAG scans, keyboard-only traversal of Popup/Side Panel/Dashboard, XSS payload injection tests in synthetic page labels, CSP violation checks, `npm.cmd audit`.
