# Personal Auto Fill Assistance (PAFA)

**Status:** Phase 1 foundation (MV3 extension core, window-scoped Side Panel authorization sync, least-privilege permissions, and UI shell) implemented and tested locally (`50/50` unit tests, `7/7` Playwright E2E tests, clean Chrome & Edge MV3 builds). Manual retail Chrome/Edge toolbar smoke verification is pending before starting Phase 2.

PAFA is a local-first, privacy-focused **Manifest V3** browser extension for **Google Chrome** (primary, `minimum_chrome_version: "120"`) and **Microsoft Edge** (secondary). Its goal is to help users accurately fill diverse online forms using locally stored profiles, locally parsed résumés, and a structured Answer Bank—without inventing information, hiding confidence evidence, requiring paid AI services, or auto-submitting forms.

---

## Current Implemented Scope (Phase 1 – 1.3 Foundation)

> **Honest Status:** Profiles, Encrypted Vault, Résumé Import, Answer Bank, Form Detection, Matching, and Form Filling are **Not Yet Implemented** in this phase and remain gated for Phases 2–5. The Dashboard displays explicit `Not Yet Implemented` placeholders for upcoming modules.

- **Least-Privilege Manifest V3 Configuration:**
  - Declares strictly `activeTab`, `scripting`, `storage`, and `sidePanel` permissions.
  - Zero broad `host_permissions`, `optional_host_permissions`, `tabs`, `cookies`, `debugger`, `webRequest`, or persistent content scripts.
  - Strict extension pages CSP (`script-src 'self'; object-src 'self';`) with zero remote executable code.
- **Toolbar Authorization & Window-Scoped Side Panel Synchronization (Phase 1.3):**
  - Synchronous `browser.sidePanel.open()` before async work preserves the browser user gesture on toolbar clicks (`chrome.action.onClicked`).
  - Side Panel binds explicitly to its owning window (`browser.windows.getCurrent()`), validates `{ windowId, tabId? }` in strict Zod schemas, filters tab/session listeners by owning window and active tab, and fails safely if a window cannot be resolved.
  - Passive status inspection never auto-injects scripts; explicit **Check Connection** relies directly on Chrome's `browser.scripting.executeScript` enforcement (even when `tab.url` is omitted without the `tabs` permission) and clears stale `pafa_session_authorized_tabs` hints on permission denial or restricted pages.
- **Stateless Service Worker & Security Boundary:**
  - Fail-closed `TRUSTED_CONTEXTS` storage access-level enforcement on both `storage.local` and `storage.session` before protected reads/writes.
  - Strict UI sender authorization separating `/sidepanel.html` and `/dashboard.html` roles with `.strict()` Zod message validation and zero content-script command/ACK endpoints.
  - Document-bound isolated-world verification using Chrome's returned `documentId` and bounded page metadata snapshots with latest-operation ownership and navigation/tab-switch invalidation.
- **Accessible Extension UI Shell:**
  - **Side Panel:** Live tab authorization/connection state (`Ready`, `Connected`, `Authorization Required`, `Restricted Page`, `Connection Error`), explicit **Check Connection** and **Refresh Status** controls, sanitized launch diagnostics, and Dashboard navigation.
  - **Dashboard:** Multi-route shell (`Overview`, `Profiles`, `Résumé Management`, `Answer Bank`, `History`, `Settings` with Light/Dark/System theme persistence, and `Privacy & Security` displaying live permission and storage isolation status).

---

## Technology Stack

- **Extension Framework:** WXT (`0.21.5`), Manifest V3
- **UI & Styling:** React (`19.3.1`), Tailwind CSS (`4.3.5`), custom CSS design tokens
- **Language & Validation:** TypeScript (`5.9.3`, strict mode), Zod (`4.6.7`)
- **Testing & Quality:** Vitest (`5.1.2`), Happy DOM (`21.0.4`), Playwright (`1.65.2`), `@axe-core/playwright` (`4.14.1`), ESLint (`10.16.0`)

---

## Project Structure

```text
src/
├── background/
│   ├── connections.ts        # Window-scoped tab resolution, scripting check, liveness & ownership
│   ├── lifecycle.ts          # Toolbar action launch, session auth signals, tab update/close cleanup
│   └── messageRouter.ts      # Fail-closed storage gate, UI role checks, Zod request dispatch
├── components/
│   └── ui/Primitives.tsx     # Accessible shared UI primitives (Button, Card, StatusPill)
├── entrypoints/
│   ├── background.ts         # MV3 Service Worker event registration
│   ├── dashboard/            # 7-route Dashboard UI (HTML/TSX entrypoint)
│   └── sidepanel/            # Side Panel UI with window binding & live session sync
├── public/icon/              # Extension PNG icons (16, 32, 48, 128)
├── shared/
│   ├── errors.ts             # Sanitized browser error mapping
│   ├── messages.ts           # Strict Zod schemas for UI requests, status, diagnostics, responses
│   ├── permissions.ts        # Structured URL scriptability & restricted-origin policy checks
│   ├── security.ts           # Sender classification & allowlisted UI entrypoint routing
│   ├── storage.ts            # TRUSTED_CONTEXTS isolation enforcement, theme & session hints
│   └── theme.ts              # Light/Dark/System theme controller
└── styles/tokens.css         # Design tokens and accessible focus styles

tests/
├── unit/                     # Vitest + fakeBrowser suites (50 tests across 7 files)
└── e2e/                      # Playwright MV3 + axe-core Chromium suites (7 tests across 2 files)
```

---

## Development & Verification Commands (Windows PowerShell)

Use `npm.cmd` in Windows PowerShell environments where `.ps1` shims are restricted:

```powershell
npm.cmd install          # Install dependencies & run wxt prepare
npm.cmd run dev          # Start WXT Chrome MV3 dev build
npm.cmd run dev:edge     # Start WXT Edge MV3 dev build
npm.cmd run typecheck    # TypeScript strict check (wxt prepare && tsc --noEmit)
npm.cmd run lint         # ESLint check
npm.cmd run test:unit    # Run Vitest unit suite (7 files, 50 tests)
npm.cmd run build        # Production Chrome MV3 build -> .output/chrome-mv3
npm.cmd run build:edge   # Production Edge MV3 build   -> .output/edge-mv3
npm.cmd run test:e2e     # Run Playwright MV3 + axe-core E2E suite (7 tests, sequential worker)
npm.cmd run zip          # Package Chrome MV3 archive
npm.cmd run zip:edge     # Package Edge MV3 archive
```

---

## Manual Installation & Smoke Test (Unpacked Chrome / Edge)

Automated Playwright runs cannot click native browser-chrome toolbar icons (`MANUAL VERIFICATION REQUIRED`), so verify the native `activeTab` flow manually on clean/isolated browser profiles:

1. Build both targets with `npm.cmd run build` (outputs `.output/chrome-mv3`) and `npm.cmd run build:edge` (outputs `.output/edge-mv3`).
2. Open a fresh, isolated Chrome or Edge profile (`chrome://extensions` or `edge://extensions`), enable **Developer mode**, click **Load unpacked**, and select `.output/chrome-mv3` (Chrome) or `.output/edge-mv3` (Edge).
3. Open a standard HTTPS page (for example, `https://example.com`) and click the **PAFA** toolbar icon:
   - Confirm the native Side Panel opens immediately and updates to `Ready` without needing a reload (even if the Side Panel was already open displaying `Authorization Required`).
4. Click **Check Connection** and verify the status updates to **Connected** with the current page origin and title.
5. Verify lifecycle boundaries:
   - **Same-origin navigation:** Status resets from **Connected** to **Ready**, and re-checking succeeds.
   - **Cross-origin navigation:** `activeTab` resets cleanly and shows **Authorization Required** until the toolbar icon is clicked again.
   - **Multiple windows:** Focusing a second browser window (e.g. `chrome://version`) does not redirect Window 1's Side Panel or fail checks on Window 1.
   - **Restricted browser pages:** Navigating to `chrome://extensions` or `chrome://settings` and checking shows **Restricted Page**.
6. Open **Dashboard** from the Side Panel to verify **Privacy & Security** (`Enforced: TRUSTED_CONTEXTS`, exact 4-permission manifest) and **Settings** theme persistence.

---

## Planned Phases

- **Phase 2:** Encrypted local vault (`Web Crypto AES-256-GCM` + `PBKDF2-SHA256`), Multi-Profile CRUD, Answer Bank, and local PDF (`PDF.js`) / DOCX (`Mammoth.js`) résumé import with explicit review staging.
- **Phase 3:** Form detection engine (standard controls, ARIA/custom controls, open Shadow DOM, dynamic/multi-step forms).
- **Phase 4–5:** Multi-layer local matching engine, evidence-based confidence scoring, controlled correction learning, reliable field filling/verification, and undo support.
- **Phase 6–9:** Complete UI workflows, code & security audit, compatibility/accessibility/performance hardening, and release packaging.
