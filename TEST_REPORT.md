# TEST_REPORT.md — PAFA Testing Strategy & Execution Ledger

**Current Phase:** Phase 0 (Pre-Implementation)  
**Test Execution Status:** **No application code exists yet.** Only Phase 0 environment & repository inspection commands have been executed.

---

## 1. Phase 0 Observed Verification Checks

| Date (UTC/Local) | Check | Command Executed | Observed Result |
|---|---|---|---|
| 2026-12-10 | Workspace & Git status check | `Get-ChildItem -Force; git status` | Git repo present (`main` tracking `origin/main` at `89b5140 First commit`); `.playwright-mcp/` untracked. |
| 2026-12-10 | Toolchain version check | `node -v; npm.cmd -v; pnpm --version; python --version` | Node `v24.14.1`, npm `11.11.0`, Python `3.14.3`, `pnpm` not installed. |
| 2026-12-10 | Unit / Integration / Build / Lint | *Not run* | Deferred to Phase 1 (no `package.json` or source files yet). |
| 2026-12-10 | Playwright MV3 / Accessibility / Retail Chrome-Edge E2E | *Not run* | Deferred to Phase 1–9. |

---

## 2. Planned Test Suites (Phases 1–9)

1. **Unit Tests (`Vitest` + `wxt/testing/fake-browser`):**
   - Crypto module: PBKDF2 key derivation, AES-GCM-256 round-trip, wrong passphrase failure, lock/unlock state clearing.
   - Validation schemas (`zod`): profile import/export validation, corrupted payload rejection, untrusted content-script message rejection.
   - Matching & Disambiguation: exact, alias, WHATWG `autocomplete` token order, all 7 lookalike disambiguation pairs, sensitivity gating, Evidence Score & explanation accuracy.
   - Résumé parser: synthetic PDF/DOCX/TXT extraction, empty/corrupt/password-protected error handling, zero-hallucination guarantee on missing sections.
2. **DOM & Framework Integration Tests (`Vitest`):**
   - Multi-signal descriptor extraction (`<label>`, `aria-labelledby`, `aria-describedby`, `<fieldset>`, open Shadow DOM).
   - Native setter + synthetic event sequence & undo snapshot/restore.
3. **Browser E2E Tests (`Playwright` via `channel: 'chromium'` persistent isolated context):**
   - Extension loads unpacked MV3 cleanly; Service Worker wakes after idle termination without state loss.
   - Permission flows: `activeTab` scan, Side Panel `permissions.request` per-origin grant & revocation, restricted page graceful error.
   - Synthetic local test harness forms simulating: standard HTML, React controlled inputs, Angular reactive forms, Vue `v-model`, multi-step wizards, dynamic conditional fields, custom `combobox`/`listbox` dropdowns, open Shadow DOM, same-origin vs cross-origin iframes, `<input type="file">` upload confirmation & rejection fallback.
   - Portal structural replicas (synthetic offline fixtures inspired by Google Forms, Microsoft Forms, Greenhouse, Lever, Workday patterns — never submitting real accounts).
   - Security regression tests: XSS string in field label, prompt-injection directive hidden in DOM, pre-filled field overwrite protection, legal consent checkbox block.
4. **Accessibility & Audit Tests:**
   - `@axe-core/playwright` on Popup, Side Panel, Dashboard, Onboarding.
   - Keyboard-only navigation & focus order checks.
   - `npm.cmd audit` & bundle size check.
5. **Manual Retail Browser Verification (Phases 7 & 9):**
   - Load unpacked/ZIP build in isolated clean profile on retail Google Chrome and Microsoft Edge (required because Playwright docs verify Chrome/Edge removed extension side-load CLI flags).
