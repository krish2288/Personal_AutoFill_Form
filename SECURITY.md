# SECURITY.md — PAFA Security & Privacy Architecture

**Status:** Phase 0 Approved + Phase 1 Vault Specification Prepared (2026-12-10)  
**Security Posture:** Local-first, zero-telemetry, defense-in-depth across untrusted web renderers

---

## 1. Threat Model & Trust Boundaries

| Boundary | Trust Level | Threats Mitigated | Controls |
|---|---|---|---|
| **Host Web Page & DOM** | **Untrusted** | XSS via page labels/values, hidden prompt-injection text, DOM clobbering (`window` named items), clickjacking, hostile form scripts. | Never `innerHTML`/`eval` page text; sanitize/bound extracted text lengths; frame AI inputs as untrusted data; ignore hidden (`display:none` / `aria-hidden`) directive text for AI prompts; never touch payment/auth/CAPTCHA controls. |
| **Content Script (`ISOLATED` world)** | **Partially Untrusted** (same renderer process as page; side-channel/renderer compromise risk per Chrome docs) | Compromised renderer reading profile vault, requesting arbitrary URLs, or spoofing sensitive actions. | Content scripts hold **zero** profile/vault data, keys, or API credentials. Receive only explicitly authorized action payloads (in Phase 1: ping/connectivity verification only). |
| **Service Worker & Extension Pages** | **Trusted (`chrome-extension://<id>`)** | Forged messages from content scripts/external pages, SW idle state loss, XSS in extension UI. | Validate `MessageSender` (`sender.id === chrome.runtime.id`, validate `sender.tab`, `sender.frameId`, `sender.documentId`, `sender.origin`), enforce Zod schema validation on all messages, disallow `externally_connectable`, strict MV3 CSP (`script-src 'self'; object-src 'self'`). |
| **Local Storage (`chrome.storage` / Future IndexedDB)** | **Local Device At-Rest** | Plaintext inspection of local Chrome profile disk files; content script reading `chrome.storage.local`. | Call `chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })` in Phase 1; store Phase 2+ sensitive profiles, answer banks, résumé binaries, and API keys encrypted (`AES-256-GCM`) in extension-origin **IndexedDB**. |
| **Optional External AI APIs (Later Phases)** | **External Third-Party (Opt-In)** | Accidental PII/secret exfiltration, billing misuse, prompt injection execution. | Disabled by default; explicit consent banner; per-request data minimization; HTTPS only (`http://localhost` / `127.0.0.1` allowed only for local Ollama). |

---

## 2. Permission Minimization Strategy

- **Phase 1 Manifest Permissions:** Strictly limited to `activeTab`, `scripting`, `storage`, and `sidePanel`.
- **Prohibited in Phase 1:** No `tabs`, `unlimitedStorage`, `contextMenus`, `webRequest`, `debugger`, `cookies`, `<all_urls>`, or wildcard `host_permissions` / `optional_host_permissions`.
- **Future Opt-In Per-Origin Access (Phase 3+):** When multi-step cross-origin support is introduced later, only the specific required origin will be requested upon an explicit user gesture, with in-app inspection and revocation controls.
- **No Passive Background Scanning:** Content scripts are injected/invoked only in response to explicit user actions (`activeTab` via toolbar click + explicit user checks).

---

## 3. Encrypted Vault Architecture Specification (Prepared for Phase 2 Implementation)

*Note: Phase 1 does **not** store personal user information or implement partial/insecure vault shortcuts. Full cryptographic vault implementation occurs in Phase 2 according to this specification.*

### 3.1 Cryptographic Primitives (`Web Crypto API` / `crypto.subtle`)
- **Authenticated Encryption:** `AES-256-GCM` (`{ name: 'AES-GCM', iv, additionalData }`).
  - Every encryption operation MUST generate a fresh **96-bit (12-byte) cryptographically secure random nonce/IV** via `crypto.getRandomValues(new Uint8Array(12))`. Nonce reuse with the same key is strictly prohibited.
  - Bind **Additional Authenticated Data (AAD)** (e.g., `vaultSchemaVersion`, `recordType`, `recordId`) to prevent ciphertext substitution across record types.
- **Passphrase-Based Key Derivation (`OD-001` Default Model):**
  - Primary algorithm: `PBKDF2` with `SHA-256` (`crypto.subtle.deriveKey`).
  - Unique **128-bit (16-byte) CSPRNG salt** per vault (`crypto.getRandomValues`).
  - **Versioned KDF Parameters Stored With Vault Header:**
    ```json
    {
      "vaultFormatVersion": 1,
      "kdf": {
        "algorithm": "PBKDF2",
        "hash": "SHA-256",
        "iterations": 600000,
        "saltB64": "..."
      },
      "cipher": "AES-256-GCM"
    }
    ```
  - **KDF Cost Calibration (Phase 2 Task):** Benchmark on the target Windows 11 / Ryzen 5 5600H / 8 GB RAM host to confirm `>= 600,000` PBKDF2-SHA256 iterations complete within acceptable interactive unlock latency (~150–400 ms) without starving the extension UI.
- **Two-Tier Key Hierarchy (KEK -> DEK):**
  - Passphrase + salt derives a **Key Encryption Key (KEK)** (`AES-KW` or `AES-GCM` key-wrapping).
  - A random 256-bit **Data Encryption Key (DEK)** is generated once per vault and encrypted/wrapped by the KEK.
  - **Benefit:** Changing the user's passphrase re-wraps only the DEK without needing to re-encrypt every stored résumé binary and profile record; rotated KDF parameters only require re-wrapping the DEK on unlock.

### 3.2 Unlock, Lock & Session-Key Lifecycle
1. **Locked State (Default on Browser Launch / Reload):** Only the public vault header (salt, versioned KDF params) and encrypted ciphertext blobs reside in IndexedDB. No DEK exists in `chrome.storage.session` or worker memory.
2. **Unlock:** User enters passphrase in trusted Side Panel or Dashboard -> `PBKDF2` derives KEK -> unwraps DEK -> stores session DEK material strictly in **`chrome.storage.session`** (memory-only, never persisted to disk, default `TRUSTED_CONTEXTS` — explicitly asserted via `setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })`).
3. **Service Worker Restart Resilience:** Because MV3 service workers terminate after ~30s idle, the SW retrieves the active session DEK from `chrome.storage.session` on demand while the vault remains unlocked—never from content scripts or disk storage.
4. **Automatic Locking:** Configurable inactivity timeout (e.g., 15 / 30 / 60 min via `chrome.alarms`) and explicit **"Lock Vault"** button immediately clear `chrome.storage.session` and wipe in-memory key references.
5. **No Insecure Auto-Unlock:** Passphrases and raw keys are NEVER stored in `chrome.storage.local`, `localStorage`, or IndexedDB plaintext. If any optional convenience mode is ever evaluated later (`OD-001`), it must be explicitly differentiated and never represented as equivalent to passphrase encryption.

### 3.3 Encrypted Backup, Recovery, Deletion & Migration
- **Encrypted Backups (`.pafa-backup`):** Standalone JSON envelope containing `vaultFormatVersion`, fresh random salt, versioned KDF parameters, IV, AAD, and `AES-256-GCM` ciphertext of exported profiles/answer bank. Importing requires the backup's passphrase.
- **Plaintext JSON Exports:** Require an explicit risk confirmation dialog; never include optional AI API keys by default.
- **Recovery Limitation:** Local-first zero-knowledge design means **forgotten passphrases cannot be recovered** by PAFA. Onboarding must display an explicit passphrase recovery notice and encourage periodic encrypted backups.
- **Secure Deletion & Migration:**
  - One-click **Wipe Vault** clears `chrome.storage.session`, `chrome.storage.local`, and deletes the IndexedDB database (`indexedDB.deleteDatabase`).
  - Schema migrations increment `vaultFormatVersion`, run inside an explicit unlock session, validate migrated payloads with Zod, and keep rollback safety before committing.

### 3.4 Explicit Threat-Model Limitations
- **Compromised OS / Active Browser Session While Unlocked:** While the vault is unlocked in `chrome.storage.session`, malware running under the same OS user with access to browser memory or DevTools inspection of extension pages could read unlocked session material. Auto-lock timers minimize exposure windows.
- **Compromised Host Renderer Process:** Content scripts execute in the webpage renderer process; therefore, PAFA never passes the vault, DEK, or unapproved profile fields to content scripts.
- **Keylogging / Malicious Browser Extensions:** Browser extensions cannot defend against OS-level keyloggers or malicious peer extensions granted broad browser debugging privileges.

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
