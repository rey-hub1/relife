# CLAUDE.md — ReLife

Technical context, architectural rules, and operational guidelines for Claude Code and AI agents working on the **ReLife** codebase.

---

## 1. Project Overview

**ReLife** is a private, self-hosted personal operating system and productivity cockpit built with **PHP 8.5** and **PostgreSQL 17** (with MySQL 8.4 compatibility).
- **Frontend Architecture:** Zero-build vanilla JavaScript (ES modules) and CSS design tokens. The main shell (`public_html/index.html`) coordinates isolated sub-applications running as same-origin `<iframe>` instances (`#dashboard`, `#assistant`, `#focus`, `#finance`, `#task`, `#kanban`, `#calendar`, `#goals`, `#notes`, `#notepad`, `#settings`).
- **Backend Architecture:** Pure PHP runtime. Domain business logic lives in `lib/`. Public HTTP entrypoints route through `server.php` (development router) and `lib/api_router.php` (canonical domain dispatcher for `/api/v1`).
- **AI Engine:** Dual-pipeline assistant consisting of **Typesafe AI (Jev)** for instant, probabilistic classification & ledger execution, combined with a multi-provider LLM conversational agent (OpenAI, Anthropic, Gemini, 9Router, Ollama) equipped with safety approval gates.

---

## 2. Essential Commands Reference

### Development Server
```bash
# Run local dev server (port 8000 on localhost; PHP_CLI_SERVER_WORKERS is required for concurrency)
PHP_CLI_SERVER_WORKERS=4 php -S localhost:8000 -t public_html server.php
```

### Verification & Automated Testing
```bash
# Standalone PHP test suite (zero external dependencies required)
php tests/assistant_test.php && php tests/api_test.php \
  && php tests/obligations_test.php && php tests/kanban_goal_test.php \
  && php tests/credentials_test.php && php tests/logout_test.php && php tests/proxy_test.php \
  && php tests/habittify_logs_test.php && php tests/habittify_rollback_test.php \
  && php tests/notepad_main_test.php && php tests/notepad_notion_test.php && php tests/habit_notion_test.php

# Node.js tests (browser script parsing, security headers, focus timer, bento tokens)
node --test tests/*.test.mjs

# Syntax check (lint) all tracked PHP files
git ls-files '*.php' | xargs -n 1 php -l
```

### AI Model & Configuration Sync
```bash
# Apply model/provider settings defined in AGENTS.md directly to assistant_settings in DB
php tools/apply-agent-config.php
```

### Background Cron Tasks
```bash
# Charge monthly recurring bills (idempotent, dry-run available)
php tools/charge-recurring.php --dry-run
php tools/charge-recurring.php

# Sync daily habits to Notion database (idempotent, dry-run available)
php tools/sync-habits-notion.php --dry-run
php tools/sync-habits-notion.php
```

### VPS Deployment
```bash
# Deploy to remote VPS with syntax validation, rsync, DB backup, and auto-rollback
tools/deploy-vps.sh --dry-run
tools/deploy-vps.sh
```

---

## 3. Repository Architecture & File Map

| Path | Purpose & Responsibilities |
| :--- | :--- |
| `server.php` | Dev server router. Explicit routing blocks via `if ($relativePath === '...')`. Route new endpoints here. |
| `auth.php` | Session management, `life_os_require_auth()`, `life_os_require_csrf()`. Rotates session on login (`session_regenerate_id(true)`). |
| `db.php` | Singleton PDO instance (`life_os_db()`) and migration bootstrapper (`life_os_migrate()`). |
| `lib/api_router.php` | `api_dispatch($db, $method, $path, $body, $query)` — sole domain dispatcher for goals, tasks, habits, finance, and notes. |
| `lib/api_response.php` | Normalized JSON responses (`api_json`, `api_error`) and strict validator `api_fields()`. |
| `lib/state_store.php` | Application state document store (`app_state` table) with Compare-And-Swap (CAS) revision checks. |
| `lib/schema.php` | `LIFE_OS_SCHEMA_VERSION = 11` + Dual migration pipelines: `pgsql_init` (PostgreSQL) and versioned array (MySQL). |
| `lib/secret_box.php` | AES-256-GCM encryption with contextual AAD binding: `lifeos-assistant\|<user_id>\|<field>`. |
| `lib/ai_chat.php` | Multi-engine LLM abstraction layer (Anthropic, Gemini, OpenAI, 9Router). Normalizes completions into `{text, tool_calls[]}`. |
| `lib/assistant.php` | Assistant execution loop, thread management, approval gate state machine, and settings. |
| `lib/assistant_jev.php` | Typesafe AI (Jev) preflight classifier: parses intents, confidence scoring, shortcuts, and instant mutations. |
| `lib/assistant_jev_catalog.php` | Intent and vocabulary catalog for Jev preflight rules. |
| `lib/assistant_tools.php` | AI tool declarations, JSON schemas, mutation categorization, and execution dispatchers. |
| `lib/assistant_ledger.php` | Notion **MoneyLine** ledger integration (balances, expenses, income, transfers, reconciliation). |
| `lib/assistant_debts.php` | Internal debt management (`assistant_debts` table) with MoneyLine balance synchronization. |
| `lib/assistant_recurring.php` | Recurring monthly obligations list (`assistant_recurring` table). |
| `lib/assistant_packages.php` | Binderbyte parcel tracking integration (`assistant_packages` table). |
| `lib/assistant_schedule.php` | Notion task database schedule events (start and end times). |
| `lib/assistant_whatsapp.php` | WAHA (WhatsApp HTTP API) message dispatch with strict owner-approval controls. |
| `lib/notion_client.php` | Notion API client (API version `2025-09-03`, accessing databases via `/data_sources/<id>`). |
| `public_html/index.html` | Shell containing navigation bar, Pomodoro focus workspace, and hidden iframe containers. |
| `public_html/assets/os.js` | Shell router, global spotlight (`Cmd+K`), theme synchronizer, and cross-iframe message bus. |
| `public_html/assets/tokens.css`| Shared CSS custom properties (colors, typography, spacing, elevations, themes). |

---

## 4. Invariants & Critical Pitfalls

### 1. `api_fields()` Rejects Unexpected Fields
- `api_fields($body, $allowed)` throws HTTP 422 if any unrecognized field is present.
- **Gotcha:** Mutation actions often send an `action` parameter in `$body`. You **must** call `unset($body['action'])` before validating fields with `api_fields()`.

### 2. JSON Schema Properties Must Be `(object)[]`
- When declaring tool parameter schemas in `lib/assistant_tools.php`, an empty `properties` array in PHP encodes to `[]` in JSON instead of `{}`.
- LLM providers reject `properties: []`. Always cast empty properties to an object: `'properties' => (object)[]`.

### 3. Dual Migration Pipeline Is Mandatory
- ReLife supports both PostgreSQL and MySQL:
  1. PostgreSQL runs `life_os_schema_pgsql_init()` on every connection (`CREATE TABLE IF NOT EXISTS`).
  2. MySQL runs numbered incremental functions in `life_os_migrate()`.
- **Rule:** Any new table or column must be added to **BOTH** `pgsql_init` in `lib/schema.php` **AND** a new migration function in the MySQL array. Omitting either breaks one of the database engines.

### 4. Concurrency & Session Lock Contention
- PHP sessions lock the session file until script completion or `session_write_close()`.
- If an endpoint executes slow external requests (e.g., `weather.php` [up to 12s], `assistant.php`, `*-notion.php`), all subsequent requests from that user (such as `/state.php` polled by iframes) are blocked.
- **Rule:** Call `session_write_close()` immediately after authentication and CSRF checks in any long-running or external endpoint.

### 5. CSRF Invalidation on Login
- `life_os_login()` invokes `session_regenerate_id(true)`.
- Iframes pre-rendered before login hold stale CSRF tokens. An `Invalid request token` error from an iframe is usually due to this lifecycle. The shell refreshes iframes upon login.

### 6. Secret Box Context Binding
- Secrets stored in `assistant_settings` (`api_secret`, `notion_secret`, `waha_secret`, `binderbyte_secret`, `typesafe_secret`) are encrypted using `secret_box_seal($plaintext, $context)`.
- Context **must** match: `'lifeos-assistant|' . $userId . '|' . $field`.
- Plaintext secrets must **never** be written directly via raw SQL or sent to browser clients.

### 7. Task Container Validation: Goal vs Kanban
- `tasks_validate()` enforces strict mutually exclusive container rules:
  - `source = 'kanban'`: Requires `board_id` and `column_id`. Rejects `goal_id`.
  - `source = 'goal'`: Requires `goal_id`. Rejects `board_id` and `column_id`.
- Sending an empty string `""` for the irrelevant container causes validation failure.

### 8. Optimistic UI Caching & Prefix Safeguards
- Notion-backed apps (such as `task/static/app.js`) render immediately from `localStorage` (`lifeos_state_cache_tasks`) while synchronizing with the server in the background.
- Upon logout, `login.php` purges all `localStorage` keys prefixed with `lifeos_state_cache` to prevent multi-user data leakage. Never alter this prefix.

### 9. Approval Gate Logic: Per-Call Mutating Check
- Mutating tools are held for user confirmation based on the configured approval mode (`routine_only`, `everything`, `never`).
- Tools with mixed read/write capabilities (like `lifeos_habits` or `moneyline`) are evaluated using `assistant_call_is_mutating($name, $arguments)` rather than static tool flags.
- **WhatsApp Rule:** Messages directed to any phone number other than the user's own `waha_owner` are **always** held for confirmation, regardless of approval mode.

### 10. Registering New Shell Applications
- When adding a new workspace app:
  1. Add `<iframe id="app_name" ...>` to `public_html/index.html`.
  2. Add `app_name` to `UI_PAGES` and `route()` in `public_html/assets/os.js`.
  3. Insert navigation anchor in `public_html/index.html` or dynamically in `os.js`.
  4. Bump asset query version (`?v=...`) to ensure cache busting.

---

## 5. Coding Standards & Conventions

- **PHP:**
  - `declare(strict_types=1);` at the top of every PHP file.
  - No external PHP frameworks; stick to clean, idiomatic vanilla PHP.
  - Use PDO prepared statements with named or positional parameters for all database interactions.
  - Return JSON via `api_json($data, $status)` or `api_error($code, $message, $status, $details)`.
- **Frontend:**
  - Pure Vanilla JavaScript ES modules (`import`/`export`). No build tools (no webpack, vite, or babel).
  - Semantic HTML5 and accessible markup (`aria-*` attributes, keyboard accessibility).
  - Theme-aware styling using CSS variables defined in `assets/tokens.css`.
- **Testing:**
  - Fast, isolated unit and integration tests.
  - Zero mock-server dependencies for core tests.
  - Run the test suite before committing any changes.


<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:1105d646 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/core-concepts/sync-concepts.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->

## Kanban workspace
See [context/kanban-workspace.md](context/kanban-workspace.md) for the UI, filters, quick-create flow and validation.
