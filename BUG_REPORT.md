# BUG_REPORT.md — PAFA Defect Ledger & Platform Hazards

**Status:** Phase 1 Complete — Zero known open P0/P1 bugs.

---

## 1. Resolved Phase 1 Bugs

| ID | Severity | Symptom | Root Cause | Fix & Verification |
|---|---|---|---|---|
| **BUG-001** | P1 (Blocker) | Unpacked extension failed to load in Chromium (`Extensions.loadUnpacked`: `Could not load icon 'icon/16.png'`). | WXT v0.20+ defaults `publicDir` to `<root>/public`, so `src/public/icon/*.png` was not copied into `.output/chrome-mv3`. | Set `publicDir: 'src/public'` in `wxt.config.ts` and added icon-file existence assertion in `tests/e2e/extension.spec.ts` Test 1. **Verified Fixed** (`wxt build` + Playwright E2E). |
| **BUG-002** | P1 (Functional/Auth) | Dashboard (`dashboard.html`) received `Rejected malformed or unauthorized content-script message` when calling `PAFA_GET_PRIVACY_SNAPSHOT`. | `classifyMessageSender()` checked `if (sender.tab)` before checking `chrome-extension://<ownId>/`, misclassifying extension pages opened inside browser tabs as content scripts. | Updated `classifyMessageSender()` in `src/shared/security.ts` to validate `chrome-extension://<ownId>/` + `origin` + `frameId === 0` before checking `sender.tab`. **Verified Fixed** (Unit test + Playwright Test 2). |

---

## 2. Open Bugs & Phase 1 Known Limitations

| ID | Category | Description & Impact | Mitigation / Target Phase |
|---|---|---|---|
| **LIM-001** | Testing Boundary | Playwright cannot click Chrome's native toolbar icon to grant `activeTab` or open Chrome's native Side Panel drawer; retail Chrome/Edge block `--load-extension` CLI flags. | Automated E2E covers unmodified build boundaries (`needs_gesture`, `restricted`) + ephemeral `127.0.0.1` copy for content-script handshake; manual retail Chrome/Edge smoke test documented in `README.md`. |
| **LIM-002** | Compatibility | `minimum_chrome_version: "120"` is declared and APIs verified against docs, but automated tests ran on Chromium 159 (`playwright` `chromium-1255`). | Test on target Chrome/Edge versions if available during Phase 7/9. |
| **LIM-003** | Scope (Expected) | Profiles, Encrypted Vault, Résumé Import, Answer Bank, Form Detection, Matching, and Filling are intentionally **Not Yet Implemented** in Phase 1. | Scheduled for Phases 2–5. |

---

## 3. Pre-Implementation Platform Hazards Watchlist (Phases 2–5)

- **HAZ-001:** `activeTab` does not fire from Side Panel clicks and resets on cross-origin navigation (addressed via toolbar gesture in Phase 1; per-origin `optional_host_permissions` deferred to Phase 3+).
- **HAZ-002:** `chrome.storage.local` is unencrypted and exposed to content scripts by default -> Phase 1 already enforces `TRUSTED_CONTEXTS`; Phase 2 will store sensitive data encrypted in IndexedDB (`AES-256-GCM`).
- **HAZ-003:** MV3 service workers terminate after ~30s idle -> Phase 1 keeps all session state in `browser.storage.session` and registers listeners synchronously at top level.
- **HAZ-004:** `<input type="file">` prohibits arbitrary disk paths and some dropzones reject synthetic `DataTransfer` `FileList` -> handle with explicit confirmation and manual fallback in Phase 5.
