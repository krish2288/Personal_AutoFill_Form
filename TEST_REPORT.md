# TEST_REPORT.md — PAFA Testing Strategy & Execution Ledger

**Current phase:** Phase 1.3 (Production Authorization Repair `CX-P1-09`–`CX-P1-11`). Local automated regression suite passed; manual retail toolbar smoke test and independent review remain required before Phase 2.

## Phase 1.3 verification (Antigravity)

| Command or check | Observed result |
| --- | --- |
| `npm.cmd run typecheck` | Passed (`wxt prepare && tsc --noEmit`, 0 errors). |
| `npm.cmd run lint` | Passed (`eslint .`, 0 errors, 0 warnings). |
| `npm.cmd run test:unit` | Passed **50/50** tests across **7 suites** in `2.34 s` (`permissions.test.ts` 3, `security.test.ts` 7, `storage.test.ts` 4, `messages.test.ts` 7, `lifecycle.test.ts` 5, `messageRouter.test.ts` 15, `authorization.test.ts` 9). |
| `npm.cmd run build` | Passed (`wxt build` -> `.output/chrome-mv3`, `462.40 kB`, `999 ms`; manifest permissions `["activeTab","scripting","storage","sidePanel"]`, `minimum_chrome_version: "120"`, CSP `"script-src 'self'; object-src 'self';"`). |
| `npm.cmd run build:edge` | Passed (`wxt build -b edge` -> `.output/edge-mv3`, `462.40 kB`, `1.019 s`; identical MV3 permissions and CSP). |
| `npm.cmd run test:e2e` | Passed **7/7** tests in `17.6 s` (1 worker, isolated Chromium profiles). Tests 1–5 run on the unmodified `.output/chrome-mv3` build (`authorization.spec.ts` 2/2: simulated session `pafa_authorization_changed` sync on already-open Side Panel, stale hint clearing on missing real `activeTab`, strict multi-window `windowId`/`tabId` isolation; `extension.spec.ts` 3/3: manifest policy, Dashboard + axe-core, Side Panel + axe-core + malformed/cross-role rejection). Tests 6–7 (`extension.spec.ts`) use an ephemeral loopback host-permission test copy for full `executeScript` handshake, same-origin nav, and concurrency checks. |
| Native retail Chrome/Edge toolbar `activeTab` grant & drawer | **MANUAL VERIFICATION REQUIRED** — Playwright cannot click native browser toolbar buttons, so Test 1 in `authorization.spec.ts` simulates session storage signals (`pafa_authorization_changed`) rather than genuine native `action.onClicked` granting `activeTab`. |
| Chrome 120 baseline & natural ~30s idle SW suspension | **NOT TESTED** automatically. |

See [PHASE_1_3_AUTHORIZATION_REPAIR.md](docs/reviews/PHASE_1_3_AUTHORIZATION_REPAIR.md) for detailed regression mapping and manual smoke instructions.

## Phase 1.2 verification by Codex

| Command or check | Observed result |
| --- | --- |
| `npm.cmd run typecheck` and `npm.cmd run lint` | Passed. Final lint reported no warnings. |
| `npm.cmd run test:unit` | 41/41 tests, six suites. Deferred and fake-clock tests cover reversed completion, document invalidation, preparation/injection/validation deadlines, parallel tabs and rejected legacy messages. |
| `npm.cmd run build` and `npm.cmd run build:edge` | Passed. Both builds 456.79 kB, with identical production manifests. |
| `npm.cmd run test:e2e` | 5/5 passed in 14.9 s. One worker, isolated Chromium 159 profiles. First three tests use the production output. Two additional tests use a temporary loopback manifest copy. |
| `npm.cmd audit --audit-level=moderate` | 0 reported vulnerabilities. |
| Native Chrome/Edge toolbar, drawer and production activeTab | MANUAL VERIFICATION REQUIRED. Chrome 120 and natural worker suspension were not exercised. |

Both formerly failing race diagnostics passed in the packaged browser suite. It also delayed an older storage hint, released injection after timeout, and stopped the extension worker during a check via CDP. A subsequent request returned idle. An early test run exposed a misencoded busy-button locator, corrected before the final full run. [Phase 1.2 report](docs/reviews/PHASE_1_2_CODEX_REPAIR.md)

## Independent Codex Phase 1.1 retest (2026-12-10)

| Check | Independent result |
|---|---|
| Type checking, lint, unit | `npm.cmd run typecheck`, `npm.cmd run lint`, and `npm.cmd run test:unit` passed. 32 tests across six suites. |
| Production builds | `npm.cmd run build` and `npm.cmd run build:edge` passed at 557.46 kB each. Generated manifests matched with the four approved permissions and no host grants or persistent content scripts. |
| Playwright | `npm.cmd run test:e2e` passed 4/4 in 10.0 s using installed Chromium 159.0.8154.6 in isolated profiles. Tests 1–3 used the production output. Successful handshake and isolated-world storage denial used the temporary loopback manifest in test 4. |
| Targeted Chromium diagnostics | Verified same-origin navigation, reload, SPA navigation, cross-origin without a test-host grant, tab closure, and forced worker restart after a completed check. Reproduced older result overwrite and disabled panel controls following a tab switch. Natural suspension and in-flight worker termination were not tested. |
| Dependency advisories | `npm.cmd audit --audit-level=moderate` reported 0 vulnerabilities. |
| Native retail action, drawer and production `activeTab` | **MANUAL VERIFICATION REQUIRED** for both Chrome and Edge. Chrome 120 runtime was not tested. |

See the [independent retest](docs/reviews/PHASE_1_1_CODEX_RETEST.md) for per-finding evidence and remaining regressions.

---

## 1. Phase 1.1 Executed Verification Checks (After Final Code Edit)

| Check | Command | Scope & Conditions | Outcome |
|---|---|---|---|
| **TypeScript Typecheck** | `npm.cmd run typecheck` (`wxt prepare && tsc --noEmit`) | Strict TS (`strict: true`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`) across `src/` and `tests/` | **PASS** (0 errors) |
| **ESLint** | `npm.cmd run lint` (`eslint .`) | ESLint 10 flat config + `typescript-eslint` + `eslint-plugin-react-hooks` across all TS/TSX files | **PASS** (0 errors, 0 warnings) |
| **Unit Tests** | `npm.cmd run test:unit` (`vitest run`) | 6 suites via `wxt/testing/fake-browser`: `permissions.test.ts` (3), `storage.test.ts` (4), `security.test.ts` (7), `messages.test.ts` (5), `lifecycle.test.ts` (5), `messageRouter.test.ts` (8) | **PASS** (6 files, 32 tests passed) |
| **Chrome MV3 Production Build** | `npm.cmd run build` (`wxt build`) | Builds `.output/chrome-mv3` (`557.46 kB` total, 4 PNG icons, `connectivity.js` `92.20 kB` React-free; manifest strictly `["activeTab","scripting","storage","sidePanel"]`, `minimum_chrome_version: "120"`) | **PASS** |
| **Edge MV3 Production Build** | `npm.cmd run build:edge` (`wxt build -b edge`) | Builds `.output/edge-mv3` (`557.46 kB` total, matching MV3 manifest) | **PASS** |
| **Playwright MV3 E2E & Accessibility** | `npm.cmd run test:e2e` (`playwright test`, `channel: 'chromium'`, `workers: 1`) | Chromium `159.0.8154.6`: Tests 1–3 on unmodified `.output/chrome-mv3` (manifest policy, Dashboard 7-route navigation + `@axe-core/playwright` WCAG 2a/2aa + dark theme reload persistence, Side Panel WCAG + cross-role/bad-route/forged-ACK rejection + `needs_gesture`); Test 4 on ephemeral `os.tmpdir()` `127.0.0.1`-only copy (injection + `documentId` handshake + `ISOLATED` content-script `storage.local`/`session` denial probe + same-origin `/form-a` -> `/form-b` invalidation + concurrent/rapid tab checks + tab closure) | **PASS** (4/4 tests passed in 8.4s; 0 `@axe-core/playwright` violations; 0 console/page errors) |
| **Dependency Security Audit** | `npm.cmd audit --audit-level=moderate` | All installed npm packages | **PASS** (0 vulnerabilities) |
| **Native Toolbar Action -> Side Panel Drawer (Retail Chrome & Edge)** | *Manual retail Chrome/Edge smoke test* | Playwright cannot click native browser toolbar action buttons; retail Chrome/Edge block `--load-extension` flags | **MANUAL VERIFICATION REQUIRED** (Steps in `README.md`) |
| **Natural MV3 ~30s Idle Termination Mid-Operation** | *Unexercised automatically* | SW idle sleep timing cannot be reliably forced mid-IPC in Playwright | **NOT TESTED** |
| **Chrome 120 Oldest Baseline Binary** | *Binary not installed locally* | Declared `minimum_chrome_version: "120"` verified via official MV3 docs; runtime tested on Chromium 159 only | **NOT TESTED** |

### Important Note on Test 4 Scope Separation
Playwright's automation surface cannot click Chrome's native browser toolbar action icon to grant `activeTab` to an HTTP tab. Therefore:
- **Tests 1–3** ran against the **unmodified `.output/chrome-mv3`** production build and proved `activeTab` is never bypassed (`PAFA_CHECK_TAB_CONNECTION` returns `needs_gesture` without user gesture).
- **Test 4** used an ephemeral temporary copy of `.output/chrome-mv3` in `os.tmpdir()` with `"host_permissions": ["http://127.0.0.1/*"]` (deleted in `finally`) solely to test real `chrome.scripting.executeScript` of `/connectivity.js`, `documentId` round-trip handshake, `ISOLATED` world storage denial, same-origin navigation invalidation, and concurrent tab checks inside Chromium. This test copy does **not** prove native toolbar `activeTab` granting, which remains a required manual smoke check.

---

## 2. Historical Independent Codex Phase 1 Review (2026-12-10)

| Check | Execution and outcome |
|---|---|
| Type checking and lint | `npm.cmd run typecheck` and `npm.cmd run lint` passed. |
| Unit | `npm.cmd run test:unit` passed, 19 tests across 4 files. |
| Builds and manifests | `npm.cmd run build` and `npm.cmd run build:edge` passed at 537.14 kB each. |
| Playwright | `npm.cmd run test:e2e` passed 4/4 in 10.3 s (loopback manifest copy for Test 4). |
| Targeted Chromium diagnostics | Reproduced stale same-origin connection state and identified 7 code/security findings (`CX-P1-01`–`CX-P1-07`) plus 5 vault specification refinements -> verdict **CHANGES REQUIRED** ([PHASE_1_CODEX_REVIEW.md](docs/reviews/PHASE_1_CODEX_REVIEW.md)). |

---

## 3. Planned Test Suites (Phases 2–9)

- **Phase 2:** Web Crypto AES-256-GCM / PBKDF2-SHA256 vault tests (NFKC encoding, KEK/DEK wrapping, AAD binding, atomic passphrase change/restore, wrong passphrase/tamper errors), KDF latency benchmark on 8 GB Windows host, IndexedDB persistence, synthetic PDF/DOCX résumé parsing & error tests.
- **Phase 3–5:** DOM field detection, React/Angular/Vue controlled inputs, custom dropdowns, 10-layer matching & disambiguation pairs, post-fill verification, and undo snapshot restoration.
- **Phase 6–9:** Full UI E2E flows, synthetic portal structural fixtures, security/XSS/prompt-injection regression tests, retail Chrome & Edge manual smoke tests, and release packaging checks.
