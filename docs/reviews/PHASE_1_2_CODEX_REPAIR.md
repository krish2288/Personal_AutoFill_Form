# Phase 1.2 repair and Antigravity handover

**Status — Implemented and locally verified.** Baseline was `203c9b1` with the independent Phase 1.1 review and its ledger updates present in the checkout. Phase 2 requires independent retest, native retail verification and owner approval.

| Finding | Root cause and disposition |
| --- | --- |
| CX-P1-01 | Previously verified. Protected operations still require successful local and session storage isolation. Startup failure tests and real isolated-world denial passed. |
| CX-P1-02 | Injection preceded the old timeout, and ACK consumption preceded final publication. The worker now races the complete operation against cancellation, checks the deadline after asynchronous work, and uses Chrome's native result and document-targeted liveness check. The retired ACK is rejected on every attempt. |
| CX-P1-03 | An older consumed operation could pass validation and write over a later result. Each tab has one authoritative owner. Ownership, deadline and publication share a synchronous worker turn. An asynchronous storage change carries only a refresh hint. |
| CX-P1-04 | Navigation cleanup and status writes previously crossed separate asynchronous boundaries. Navigation and closure invalidate ownership synchronously. A delayed liveness check cannot clear a replacement owner's record. A worker restart drops all connection reports. |
| CX-P1-05 | An extension ID or optional origin did not prove that a message came from the service worker. Removing the page listener eliminates that trust decision. Chrome returns the isolated function's result to the original caller with frame/document metadata. Side Panel refreshes use browser events and protected storage change hints. UI requests still require a matching sender ID, exact packaged page, role and strict payload. |
| CX-P1-06 | Browser exception messages reached logs and UI, and a synchronous toolbar launch exception could escape. The open call is inside the try block and before the first await. Error text is allowlisted and actionable. |
| CX-P1-07 | Previously verified. Exact store host/path and lookalike regression cases passed. |
| CX-P1-08 | Status refreshes and click cleanup shared one sequence counter. Independent owners now govern result freshness and busy state. Tab changes release the obsolete check's controls. |

## Evidence

Type checking, ESLint and both WXT builds passed. The unit suite passed 41 tests across six files. The five Playwright tests passed with one worker in 14.9 seconds. The additional browser case ran the packaged UI against synthetic pages with explicit barriers around Chrome API completion. Both generated manifests declare only `activeTab`, `scripting`, `storage` and `sidePanel`. They have matching hashes, local-only script CSP and no host grants or persistent content scripts. Both build outputs measured 456.79 kB. The npm advisory query reported zero vulnerabilities.

- **Reversed completion.** Held the older check at its final tab lookup, completed a second check on the same document, then released the older call. Its result was `OPERATION_SUPERSEDED`. A normal status read returned the newer report. A separately delayed storage notification did not change the report.
- **Tab switch and timeout.** Held script injection during a packaged panel click, observed the disabled busy button, switched tabs and released the call. Both controls became usable. Holding another injection beyond five seconds produced `CONTENT_SCRIPT_TIMEOUT`, and releasing it preserved the error state.
- **Lifecycle.** Unit barriers covered same-origin and cross-origin navigation and closure during final document validation. The packaged test also terminated the worker via CDP during a check. An ordinary status read after restart returned idle.
- **Permission boundary.** Three Playwright cases used the production Chrome output. The two successful host-injection cases used an ephemeral copy with `http://127.0.0.1/*`. Content-script local/session reads remained denied. Chromium 159 was exercised. Chrome 120 and natural service-worker suspension remain untested.

## Independent retest

Antigravity should rerun the full verification commands in [TEST_REPORT.md](../../TEST_REPORT.md), inspect `src/background/connections.ts` at each await and challenge the ordering cases in `tests/unit/messageRouter.test.ts` and `tests/e2e/extension.spec.ts`. Check delayed success and failure, storage notifications arriving out of order, final document replacement, expired injections, worker replacement, and button recovery. Recheck that all page-originated messages fail and diagnostic output contains only allowlisted text. Review the vault's IV reservations, staged revision checks, lock epoch and logical-expiry limits in [SECURITY.md](../../SECURITY.md).

**Native toolbar, Side Panel drawer and production activeTab — MANUAL VERIFICATION REQUIRED.** In separate clean retail Chrome and Edge profiles, load the respective unmodified production build. On a synthetic web page, click the native toolbar action, verify the drawer opens, and run Check Connection. Navigate within the same origin, confirm stale status clears and check again. Navigate cross-origin, confirm the new origin requires the toolbar gesture, then repeat. Switch tabs during a check, close the target, and confirm both controls recover. Also check a restricted page and two browser windows. Record browser versions and actual outcomes before Phase 2 approval.
