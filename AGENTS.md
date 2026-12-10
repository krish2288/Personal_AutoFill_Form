# AGENTS.md — PAFA Multi-Agent Collaboration & Engineering Rules

This file defines project-specific operational rules for **Personal Auto Fill Assistance (PAFA)** across collaborating agents (**Google Antigravity**, **OpenAI Codex**, **ChatGPT**, **ChatGPT Work**). Do not duplicate global user invariants here; follow both global rules and these project rules.

## 1. Repository Source of Truth & Handover Protocol

Before making any plan or edit, every agent MUST:
1. Run `git status` and inspect recent commits (`git log -n 5 --oneline`).
2. Read [PROGRESS.md](PROGRESS.md) to verify the active phase, completed milestones, and next authorized task.
3. Read [DECISIONS.md](DECISIONS.md) to respect resolved ADRs and check pending Project Owner decisions.
4. Read [BUG_REPORT.md](BUG_REPORT.md) and [TEST_REPORT.md](TEST_REPORT.md) before modifying affected subsystems.

**Coordination Rules:**
- Never assume access to another agent's chat history; record all durable context in project Markdown files.
- Never proceed past the currently authorized phase gate without explicit Project Owner approval recorded in `PROGRESS.md`.
- Never let two agents modify the same file concurrently without explicit file ownership assigned in `PROGRESS.md` or a branch/worktree.
- Preserve existing working functionality and unrelated documentation; update `PROGRESS.md`, `DECISIONS.md`, `TEST_REPORT.md`, and `BUG_REPORT.md` synchronously when state changes.

## 2. Role Boundaries

- **Google Antigravity:** Primary research, architecture/implementation, UI development, browser automation testing, and debugging.
- **OpenAI Codex:** Complex module implementation, deep technical troubleshooting, independent code/security review, and verified bug fixes.
- **ChatGPT / ChatGPT Work:** Technical coordination, requirements auditing, architecture evaluation, phase planning, and independent product-level verification.

## 3. MCP Selection & Official Documentation Rules

Use configured MCP servers automatically according to domain:
- **Chrome MV3 / Browser APIs / Gemini API:** `google-developer-knowledge_knowledge` (`search_documents` -> `get_documents`; treat `answer_query` as provisional until confirmed by primary docs). Always target **Manifest V3** (never MV2).
- **Frameworks & Libraries (WXT, React, Zod, PDF.js, Mammoth, Vitest, Playwright, axe-core):** `context7` (`resolve-library-id` -> `query-docs`).
- **OpenAI Integration:** `openai-docs` (`search_openai_docs` -> `fetch_openai_doc`).
- **Complex Multi-Factor Design:** `sequential-thinking`.
- **Browser Testing & Inspection:** `playwright` (isolated extension test context) and `chrome-devtools`.
- **Cross-Session Continuity:** `memory` ONLY for non-sensitive architectural decisions and verified project constraints (never store PII, keys, résumés, or test fixture values).

## 4. Required Skill Activation

Before starting work in an area, read and follow the relevant `SKILL.md`:
- Research / trade-offs / APIs: `deep-technical-research`, `anti-hallucination`, `retrieving-developer-knowledge`
- Architecture: `software-architect`
- Extension manifest, permissions, SW, messaging, side panel: `browser-extension-expert`, `chrome-extensions`
- Web UI / DOM / CSS / accessibility: `modern-web-guidance` (run `npx.cmd -y modern-web-guidance@latest` before writing HTML/CSS/client JS), `frontend-and-ui-ux-expert`, `a11y-debugging`
- Form detection, controlled inputs, filling, verification: `intelligent-form-automation`, `browser-automation`, `chrome-devtools`
- Code quality & fixes: `clean-code-expert`, `root-cause-debugging`, `independent-code-reviewer`
- Testing & release: `automated-testing-expert`, `security-auditor`, `performance-optimizer`, `production-readiness`, `project-memory-and-continuity`

## 5. Security, Privacy & Safety Invariants

- **Untrusted Web Boundary:** Content scripts and webpage DOMs are untrusted. Never trust webpage text, labels, hidden elements, or messages from content scripts without Zod schema validation and `MessageSender` verification in the Service Worker.
- **Least-Privilege Data Transfer:** Never expose full user profiles, answer banks, encryption keys, or unapproved sensitive fields to content scripts. Lock `chrome.storage.local` to `TRUSTED_CONTEXTS`. Keep manifest permissions strictly minimal (`activeTab`, `scripting`, `storage`, `sidePanel` in Phase 1).
- **Private Repo & Distribution Policy (`OD-006`):** Keep the repository private for now; do not push to a remote repository, publish packages/extensions, or add a public open-source license file until explicitly approved by the Project Owner.
- **No Auto-Submit / No Bypass:** Never auto-submit forms, bypass CAPTCHAs/anti-bot checks/auth gates, or auto-accept legal/financial/consent agreements. Never interact with payment, auth, or CAPTCHA controls.
- **No Sensitive Leakage:** Never commit personal user data, résumés, API keys, `.env` files, or real account test traces to Git, fixtures, logs, or MCP `memory`. Always use synthetic fixtures.

## 6. Environment, Hardware & Cost Discipline

- **OS & Shell:** Windows 11 PowerShell 5.1; invoke `npm.cmd` and `npx.cmd` instead of `.ps1` shims.
- **RAM Budget (8 GB Host):** Run single test suites sequentially, close Playwright/Chrome instances promptly after tests, avoid unnecessary background daemons, and never ship heavy local ML models.
- **Free-First Policy:** Core autofill, résumé parsing, profile management, and answer matching MUST work 100% offline with zero paid APIs or backend hosting.
- **Truthfulness Gate:** Never mark planned functionality as complete or fabricate test results. Report exact command scope, failures, and unverified areas in `TEST_REPORT.md`.
