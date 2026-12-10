# BUG_REPORT.md — PAFA Defect Ledger & Pre-Implementation Watchlist

**Status:** Phase 0 (Zero implemented code bugs yet; tracking verified platform hazards to prevent during Phases 1–9.)

---

## 1. Active Implementation Bugs

*None yet — production implementation has not started (Phase 0 only).*

---

## 2. Phase 0 Verified Platform Hazards & Engineering Watchlist

These pitfalls were verified directly in official Chrome MV3 / Playwright documentation during Phase 0 and MUST be guarded against from Phase 1 onward:

| ID | Area | Verified Hazard | Required Mitigation | Target Phase |
|---|---|---|---|---|
| **HAZ-001** | Permissions / Side Panel | `activeTab` does NOT activate from Side Panel/Popup button clicks and expires on cross-origin navigation. | Use `action.onClicked` / shortcut for initial `activeTab` scan AND offer per-origin `chrome.permissions.request` synchronously in Side Panel click handler. | Phase 1 & 3 |
| **HAZ-002** | Storage Security | `chrome.storage.local` and `.sync` default to `TRUSTED_AND_UNTRUSTED_CONTEXTS` (exposed to content scripts) and store unencrypted JSON. | Call `chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })` at SW startup; store encrypted sensitive vault in extension-origin IndexedDB. | Phase 1 & 2 |
| **HAZ-003** | Side Panel API | `chrome.action.onClicked` does not fire if `default_popup` is set; `sidePanel.setPanelBehavior` requires `openPanelOnActionClick` (not `*IconClick`). | Decide popup vs direct side-panel click (`OD-002`) and test action trigger in Playwright. | Phase 1 |
| **HAZ-004** | Service Worker | SW terminates after ~30s idle; async listener registration loses replayed events; `await` before `permissions.request` drops user gesture. | Register all listeners synchronously at SW top level; persist state in `storage.session`/IndexedDB; call gesture-gated APIs synchronously before `await`. | Phase 1 |
| **HAZ-005** | E2E Browser Testing | Retail Chrome/Edge removed side-load CLI flags (`--load-extension`); Playwright must use `channel: 'chromium'`. | Configure Playwright with `channel: 'chromium'` for CI/automated E2E, plus manual retail Chrome/Edge smoke checklist in Phase 7 & 9. | Phase 1, 7, 9 |
| **HAZ-006** | File Upload Inputs | Content scripts cannot read local disk paths; synthetic `DataTransfer` `FileList` may be rejected by custom dropzones. | Require explicit upload confirmation using locally stored résumé `Blob`, and provide graceful manual fallback UI. | Phase 5 |
