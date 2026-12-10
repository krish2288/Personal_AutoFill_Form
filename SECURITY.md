# SECURITY.md — PAFA Security & Privacy Architecture

**Status:** Phase 1.2 Hardened Baseline + Refined Phase 2 Vault Specification (2026-12-10)
**Security Posture:** Local-first, zero-telemetry, fail-closed storage isolation, and defense-in-depth across untrusted web renderers

---

## 1. Threat Model & Trust Boundaries

| Boundary | Trust Level | Threats Mitigated | Controls |
|---|---|---|---|
| **Host Web Page & DOM** | **Untrusted** | XSS via page labels/values, hidden prompt-injection text, DOM clobbering (`window` named items), clickjacking, hostile form scripts. | Never `innerHTML`/`eval` page text; sanitize/bound extracted text lengths; frame AI inputs as untrusted data; ignore hidden (`display:none` / `aria-hidden`) directive text for AI prompts; never touch payment/auth/CAPTCHA controls. |
| **Content Script (`ISOLATED` world)** | **Partially Untrusted** (same renderer process as page; side-channel/renderer compromise risk per Chrome docs) | Compromised renderer reading profile vault, requesting arbitrary URLs, or spoofing sensitive actions. | Content scripts hold **zero** profile/vault data, keys, or API credentials. Receive only explicitly authorized action payloads (in Phase 1: ping/connectivity verification only). |
| **Service Worker & Extension Pages** | **Trusted (`chrome-extension://<id>`)** | Forged messages from content scripts/external pages, SW idle state loss, XSS in extension UI. | Validate `MessageSender` (`sender.id === chrome.runtime.id`, validate `sender.tab`, `sender.frameId`, `sender.documentId`, `sender.origin`), enforce Zod schema validation on all messages, disallow `externally_connectable`, strict MV3 CSP (`script-src 'self'; object-src 'self'`). |
| **Local Storage (`chrome.storage` / Future IndexedDB)** | **Local Device At-Rest** | Plaintext inspection of local Chrome profile disk files; content script reading `chrome.storage.local` or `session`. | Fail-closed `setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })` required on **both** `chrome.storage.local` and `chrome.storage.session` before protected storage/routing operations run; store Phase 2+ sensitive profiles, answer banks, résumé binaries, and API keys encrypted (`AES-256-GCM`) in extension-origin **IndexedDB**. |
| **Optional External AI APIs (Later Phases)** | **External Third-Party (Opt-In)** | Accidental PII/secret exfiltration, billing misuse, prompt injection execution. | Disabled by default; explicit consent banner; per-request data minimization; HTTPS only (`http://localhost` / `127.0.0.1` allowed only for local Ollama). |

---

## 2. Permission Minimization Strategy

- **Phase 1 Manifest Permissions:** Strictly limited to `activeTab`, `scripting`, `storage`, and `sidePanel`.
- **Prohibited in Phase 1:** No `tabs`, `unlimitedStorage`, `contextMenus`, `webRequest`, `debugger`, `cookies`, `<all_urls>`, or wildcard `host_permissions` / `optional_host_permissions`.
- **Future Opt-In Per-Origin Access (Phase 3+):** When multi-step cross-origin support is introduced later, only the specific required origin will be requested upon an explicit user gesture, with in-app inspection and revocation controls.
- **No Passive Background Scanning:** Content scripts are injected/invoked only in response to explicit user actions (`activeTab` via toolbar click + explicit user checks).

---

## 3. Encrypted Vault Architecture Specification (Refined for Phase 2 — Specification Only)

*Note: Phase 1 / Phase 1.1 do **not** store personal user information or implement the encrypted vault yet. All operations reading/writing protected storage are already gated behind fail-closed `assertProtectedStorageReady()` checks (`CX-P1-01`). Full cryptographic implementation begins only when Phase 2 is authorized.*

### 3.1 Passphrase Policy, Encoding & Key Derivation (`OD-001` Default Model)
- **Encoding & Normalization:** Passphrases MUST be normalized with Unicode **NFKC** (`passphrase.normalize('NFKC')`) and UTF-8 encoded via `new TextEncoder().encode(normalized)` before feeding `crypto.subtle.importKey('raw', ..., 'PBKDF2', false, ['deriveKey'])`. Interior spaces are preserved; minimum passphrase length (`>= 12` characters; reject whitespace-only or trivially empty inputs) is enforced at creation/change time.
- **KDF Algorithm & Versioned Parameters:**
  - `PBKDF2` with `SHA-256` (`kdfParamsVersion: 1`).
  - Baseline floor: **`iterations >= 600000`** (OWASP PBKDF2-HMAC-SHA256 recommendation), calibrated on initial vault creation so cost stays >= 600,000 without exceeding ~500 ms interactive unlock budget on the target Ryzen 5 5600H / 8 GB RAM host.
  - Stored parameters MUST never silently downgrade below `600,000`; future KDF bumps (`kdfParamsVersion: 2`) migrate atomically upon successful unlock.
- **Random Salt Format:**
  - **256-bit (32-byte)** cryptographically secure random salt via `crypto.getRandomValues(new Uint8Array(32))`, serialized as Base64 (`saltB64`) in the unencrypted `vault_header` record. Fresh salt MUST be generated on vault creation, passphrase change, and every encrypted backup export.

### 3.2 Two-Tier Key Hierarchy (KEK / DEK Separation) & Authenticated Wrapping Format
- **KEK (Key Encryption Key):** Derived deterministically from `(passphrase, salt, iterations)` via Web Crypto `PBKDF2` as a non-extractable 256-bit `AES-GCM` `CryptoKey` (`extractable: false`, usages `['wrapKey', 'unwrapKey']` or `['encrypt', 'decrypt']`).
- **DEK (Data Encryption Key):** A randomly generated 256-bit `AES-GCM` key (`crypto.getRandomValues(new Uint8Array(32))` or `generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt'])`) with a unique `dekId` UUID and `keyVersion: 1`.
- **Authenticated DEK Wrapping Format (`wrappedDek`):**
  - Wrap DEK with KEK using **`AES-256-GCM`** (`wrapKey('raw', dek, kek, { name: 'AES-GCM', iv: wrapIv, additionalData: headerAad, tagLength: 128 })`).
  - `wrapIv`: unique 96-bit (12-byte) CSPRNG IV generated on every wrap/re-wrap.
  - `headerAad`: canonical UTF-8 JSON bytes binding `{ vaultFormatVersion: 1, vaultId, dekId, keyVersion, kdfAlgorithm: 'PBKDF2', kdfHash: 'SHA-256', iterations, kdfParamsVersion: 1, saltB64, wrapIvB64 }` so any modification to salt, KDF iterations, version, or vault ID fails GCM tag verification.
  - **Ciphertext & Auth Tag Format:** Standard Web Crypto AES-GCM output buffer (`ciphertext || 128-bit authentication tag`), stored as Base64 (`wrappedDekB64`) in IndexedDB `vault_header`.

### 3.3 Record Encryption, IV Uniqueness & Additional Authenticated Data (AAD)
- **Cipher & Tag:** All encrypted IndexedDB records and backup payloads use `AES-256-GCM` with `tagLength: 128`.
- **IV Generation & Uniqueness Requirements:**
  - Every `encrypt()` call MUST generate a fresh **96-bit (12-byte) IV** via `crypto.getRandomValues(new Uint8Array(12))` stored alongside the envelope (`ivB64`).
  - The maximum lifetime budget is 1,048,576 encryption invocations per DEK across records, retries and migration. Before encryption, reserve a counter increment and a unique random IV in a short, committed IndexedDB transaction keyed by (dekId, IV). Generate candidate IVs outside the transaction. On collision, reserve another candidate. Concurrent writers serialize on the key's metadata and reservation index. Never refund failed, aborted or abandoned work or recycle a reservation after a crash. A counter limits random-collision probability but does not establish uniqueness by itself.
  - At the cap, refuse further reservations and stage rotation to a fresh random DEK, ID and independent budget. Retain the old reservation history while the key can encrypt. Restores must encrypt under a newly allocated DEK. An independently cloned or rolled-back browser profile can fork local accounting, outside the local database's guarantees. Each KEK uses a fresh salt for one wrap operation. Retrying a wrap requires a new salt and KEK.
- **Authenticated Record Envelope & Binding (AAD):**
  - Envelope schema: `{ envelopeVersion: 1, alg: 'AES-256-GCM', dekId, keyVersion, storeName, recordId, recordSchemaVersion, ivB64, ciphertextAndTagB64 }`.
  - AAD is UTF-8 JSON encoding of a fixed-order array of typed fields: ["pafa", 1, vaultId, dekId, keyVersion, storeName, recordId, recordSchemaVersion]. Specify exact string and integer encodings and verify the expected destination store, record key and header versions independently of the envelope. Use a separate domain identifier for backup payloads.
- **Vault Format Versioning:**
  - Root `vault_header` stores `vaultFormatVersion: 1`, `minCompatibleReaderVersion: 1`, `createdAt`, `updatedAt`, `kdf`, `wrappedDek`, and `migrationState: 'clean' | 'in_progress'`.

### 3.4 Unlock, Auto-Lock, Service Worker Restarts & Multi-Window Synchronization
- **Locked State (Default):** Only `vault_header` (public salt, KDF params, wrapped DEK) and encrypted record envelopes exist in IndexedDB. Zero plaintext DEK or KEK material exists anywhere on disk or in `chrome.storage.session`.
- **Session-Key Lifetime & MV3 Storage Constraints:**
  - Because `chrome.storage.session` JSON-serializes values (`CryptoKey` objects cannot be JSON-serialized cleanly) and IndexedDB persists to disk, an unlocked session stores a session-scoped active DEK payload strictly inside **`chrome.storage.session`** (memory-only in browser RAM, never persisted to disk, locked via fail-closed `TRUSTED_CONTEXTS` check in `CX-P1-01`) paired with `{ unlockedAt, expiresAt, unlockEpoch }`—NEVER in `chrome.storage.local` or IndexedDB.
  - Expiry makes a session logically unusable at the deadline. A sleeping worker cannot guarantee key deletion at that instant. On the next runnable event, clear the vault session fields and release worker/UI references. JavaScript garbage collection, browser processes, OS paging and diagnostic tooling preclude guaranteed memory zeroization.
- **Auto-Lock & Service Worker Restart Behavior:**
  - Never rely solely on in-memory `setTimeout` timers for auto-lock because Chrome terminates idle MV3 Service Workers (~30 s).
  - Authoritative enforcement checks `Date.now() >= sessionState.expiresAt` on **every** SW wakeup and before **every** vault read/write/decrypt operation; expired sessions fail closed and purge `storage.session` immediately.
  - Background periodic lock sweep via `chrome.alarms` (requires explicit Phase 2 manifest permission evaluation/approval for `'alarms'`, NOT declared in Phase 1).
- **Cross-Window Lock Synchronization:**
  - Open extension UI views (`sidepanel.html` and all `dashboard.html` tabs) listen to `browser.storage.onChanged` (`areaName === 'session'`) AND validated background `PAFA_VAULT_STATE_CHANGED` events (origin/role-checked per `CX-P1-05`).
  - When a view receives a lock notification, resumes, or regains visibility, it revalidates the current epoch and expiry before showing plaintext. Treat notifications as hints. The worker serializes lock and commit admission, rechecks epoch after asynchronous crypto and before returning plaintext or committing, and drops obsolete results.
  - Whenever `lock` triggers, TTL expires, or `unlockEpoch` changes, each runnable Dashboard and Side Panel purges in-memory React plaintext state and renders the locked prompt.

### 3.5 Atomic Mutations, Passphrase Changes, Backups & Failure Handling
- **Atomic Passphrase Change:**
  1. Verify current passphrase by unwrapping the DEK with current KEK; if `OperationError`, abort immediately without touching `vault_header`.
  2. Derive new KEK using a brand-new 32-byte salt and target `iterations` (`>= 600,000`), re-wrap the existing DEK (or optionally rotate DEK across records) with a fresh 12-byte `wrapIv` and updated `headerAad`.
  3. Commit updated `vault_header` inside a single atomic IndexedDB `readwrite` transaction (rollback cleanly on abort/error).
- **Atomic Backup Import / Restore & Migration Recovery:**
  - An encrypted export has a fresh export ID, salt, wrapping KEK and export DEK. Include the wrapped export DEK, KDF parameters, algorithm versions, wrap IV, payload IV and authenticated ciphertext in the envelope. Bound total bytes, record counts and KDF work before key derivation or allocation. Authenticate the versioned header and the complete payload before accepting data.
  - Capture the source revision, key ID and session epoch before staging. Finish all asynchronous Web Crypto, schema validation, IV reservations and record encryption before opening the commit transaction. In one short multi-store readwrite transaction, read and compare the current revision/key with the captured values and replace rows plus header/revision atomically. On conflict abort, discard staged output and reload or retry from a fresh snapshot with new reservations. Apply the same rules to restore, migration and passphrase changes, including header-only rewraps. Wait for transaction completion before reporting success.
  - For large datasets, stage bounded batches under an unpublished generation. Atomically switch the header's active generation only after completion and a revision check. Reopen from the committed header after interruption, then resume or discard unreachable staging records. Test abort before commit, stale revision, duplicate reservations, crashes between reservation and encryption, and reopen after commit. Object-store or index changes require a versionchange transaction. Unrelated asynchronous work can allow an idle IndexedDB transaction to auto-commit. [IndexedDB transaction lifecycle](https://www.w3.org/TR/IndexedDB/#transaction-lifetime-concept) and [Web Crypto AES-GCM](https://www.w3.org/TR/WebCryptoAPI/#aes-gcm).
- **Wrong Passphrase & Tamper Handling:**
  - Web Crypto `AES-GCM` tag failure (`OperationError`) MUST fail closed, never expose partial decrypted bytes, reset/retain locked state, and apply progressive in-session retry backoff after consecutive failures without writing PII or passphrase hints to storage/logs.
- **Explicit Threat-Model Limitations:**
  - Client-side `AES-256-GCM` protects at-rest IndexedDB files against offline disk inspection, webpage scripts, and (via `TRUSTED_CONTEXTS`) extension content scripts.
  - It **cannot** protect secrets while the vault is actively unlocked against malicious OS root/user processes inspecting live Chrome RAM, OS keyloggers capturing the passphrase on entry, or DevTools attached by a local attacker to trusted extension pages.
  - Zero-knowledge local-only storage means forgotten passphrases cannot be recovered by PAFA.

---

## 4. Sensitive Data Classification & Safety Gates (Phases 2–5)

1. **`normal`:** Standard name, professional contact, public links, skills, non-sensitive experience.
2. **`restricted`:** Personal email/phone, residential address, DOB, current/expected compensation, availability.
3. **`high_sensitivity`:** Government/national IDs, passport/license numbers, tax/bank/payment identifiers, demographic/EEO self-identification, medical/disability status, legal declarations, consent/terms checkboxes, CAPTCHAs/security questions, and file uploads.

- `high_sensitivity` fields NEVER auto-fill silently and NEVER auto-learn.
- Legal/consent/payment/auth/CAPTCHA controls are strictly excluded from automated filling.

---

## 5. CSP, XSS & Supply-Chain Hygiene (Enforced from Phase 1)

- Strict MV3 `extension_pages` CSP (`script-src 'self'; object-src 'self'`), zero `'unsafe-eval'`, zero inline `<script>`/handlers, zero remote executable code.
- React text escaping; zero `dangerouslySetInnerHTML` on untrusted strings.
- Minimal verified dependencies, committed `package-lock.json`, and `npm.cmd audit` checks.
