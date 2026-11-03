# ReLife — System Architecture & Technical Blueprint

[← Project overview](../README.md) · [Documentation Index](README.md) · [AI Agent Guide](../AGENTS.md) · [Claude Context](../CLAUDE.md)

This document provides a comprehensive, in-depth technical explanation of the architecture, data models, subsystems, and operational workflows of **ReLife**.

---

## 1. System Overview & Core Philosophy

**ReLife** is a private, self-hosted personal operating system designed to unify personal productivity, habit tracking, financial management, task organization, and AI assistance into a single, cohesive cockpit.

```
+---------------------------------------------------------------------------------------+
|                                    ReLife Shell                                       |
|                  (public_html/index.html + public_html/assets/os.js)                  |
|  +--------------------+  +--------------------+  +---------------------------------+  |
|  |  Navigation Header |  | Global Spotlight   |  | Theme & CSS Tokens              |  |
|  |  (PillNav + Timer) |  | (Cmd/Ctrl + K)     |  | (Light / Dark Anthropic Stone)  |  |
|  +--------------------+  +--------------------+  +---------------------------------+  |
+---------------------------------------------------------------------------------------+
        |                                                                 |
        | [Same-Origin Iframes & Cross-Frame Message Bus]                 |
        v                                                                 v
+-----------------------+  +----------------------+  +----------------------------------+
| Workspaces:           |  | Workspaces (cont.):  |  | Workspaces (cont.):              |
| - Focus (native main) |  | - Task (Notion)      |  | - Goals & Habittify (SMART/Grid) |
| - Dashboard (Bento)   |  | - Kanban (Boards)    |  | - Notepad & Notes (Markdown)     |
| - Finance (MoneyLine) |  | - Calendar (Timeline)|  | - Assistant & Settings           |
+-----------------------+  +----------------------+  +----------------------------------+
                                        |
                         [HTTP REST & Browser Requests]
                                        v
+---------------------------------------------------------------------------------------+
|                                    Backend Engine                                     |
|  +-----------------------------+  +------------------------------------------------+  |
|  | Entry & Security            |  | Domain API Dispatcher                          |  |
|  | - server.php / Apache/Nginx |  | - lib/api_router.php (/api/v1/*)               |  |
|  | - auth.php (Session & CSRF) |  | - lib/api_response.php (Validation & Errors)   |  |
|  | - secret_box.php (AES-256)  |  | - lib/state_store.php (CAS Document Engine)    |  |
|  +-----------------------------+  +------------------------------------------------+  |
|                                                                                       |
|  +---------------------------------------------------------------------------------+  |
|  | AI Assistant Subsystem                                                          |  |
|  | - lib/assistant_jev.php: Typesafe AI Preflight Fast Path (Calibrated Classifier)|  |
|  | - lib/ai_chat.php: Multi-Engine LLM Normalizer (Anthropic/OpenAI/Gemini/Ollama) |  |
|  | - lib/assistant_tools.php: Multi-Domain Tools Catalog                           |  |
|  | - lib/assistant.php: Loop Engine, Approval Gate & Thread Store                  |  |
|  +---------------------------------------------------------------------------------+  |
+---------------------------------------------------------------------------------------+
        |                                                                 |
        v                                                                 v
+--------------------------------+              +---------------------------------------+
| Database Layer (Dual Support)  |              | External Integrations                 |
| - PostgreSQL 17 (Default VPS)  |              | - Notion API (2025-09-03 Data Sources)|
| - MySQL 8.4 / MariaDB (Host/CI)|              | - WAHA (WhatsApp Gateway)             |
| - lib/schema.php (Dual Engine) |              | - Binderbyte (Logistics Tracking)     |
| - Schema Version: 9            |              | - Open-Meteo (Weather Forecasts)      |
+--------------------------------+              +---------------------------------------+
```

### Core Architectural Principles
1. **100% Data Sovereignty**: All personal data, financial transactions, credentials, and notes reside strictly on the user's private server or database. No telemetry, third-party analytics, or vendor lock-in.
2. **Zero-Build Vanilla Frontend**: The user interface relies entirely on native ES modules, vanilla DOM manipulation, and CSS custom properties. It eliminates npm bundling, webpack/vite dependencies, and framework bloat in production.
3. **Single PHP Backend Runtime**: Domain logic is written in idiomatic, strict-typed PHP 8.5. Resource usage is minimal (~256MB RAM in Docker containers).
4. **Sandboxed Micro-Frontend Shell**: Sub-applications run as independent same-origin `<iframe>` documents inside the master shell. An issue in one workspace cannot crash the entire operating system.
5. **Two-Tier AI Engine**: Fast path rule-based and calibrated probabilistic classification (Typesafe AI / Jev) for sub-second execution without LLM calls, paired with a general multi-provider conversational agent for complex tasks.
6. **Defensive Mutation Approval Gate**: Destructive mutations (deleting data, updating records, sending WhatsApp messages) are held in an approval queue until explicitly confirmed by the user.

---

## 2. Frontend Architecture: Shell & Micro-Frontends

### 2.1 The Master Shell (`public_html/index.html`)
The frontend entry point is `public_html/index.html`. It renders:
- The persistent top navigation bar with tab links and active focus timer telemetry.
- The Pomodoro **Focus Workstation** natively inside `<main id="focus">` for immediate zero-latency interaction.
- Ten hidden `<iframe>` containers with `data-src` attributes, loaded lazily upon navigation:
  - `#dashboard`: Daily productivity cockpit and bento grid.
  - `#finance`: MoneyLine ledger, account balances, and obligations.
  - `#task`: Notion tasks with optimistic local caching.
  - `#kanban`: Multi-board drag-and-drop workflow.
  - `#calendar`: Consolidated schedule, payment dues, and card deadlines.
  - `#goals`: SMART goals and habit tracking grid.
  - `#notes`: Freeform sticky notes.
  - `#notepad`: Notion-synced Markdown editor with RTL/LTR support.
  - `#assistant`: Multi-turn conversational AI interface.
  - `#settings`: Account management, API keys, and theme configuration.

### 2.2 Shell Coordinator & Routing (`public_html/assets/os.js`)
Navigation is driven by the URL hash:
```javascript
const UI_PAGES = ['dashboard', 'focus', 'finance', 'habittify', 'task', 'kanban', 'calendar', 'goals', 'notes', 'notepad', 'settings', 'assistant'];
```
- **Routing Routine (`route()`):**
  1. Reads `location.hash.slice(1)`.
  2. Resolves aliases (e.g. `#habittify` redirects to `#goals` with `?view=habits`).
  3. Iterates over iframe elements: unhides the target workspace and hides others.
  4. On first load of an iframe, swaps `data-src` into `src` with cache-busting version strings (`?v=...`).
  5. Updates navigation pills (`pillNav.setActiveByHref()`) and browser window title.
  6. Dispatches refresh events via `postMessage` to keep child frames in sync.

### 2.3 Cross-Frame Message Bus & Deep Linking
Iframes communicate with the parent shell and each other via standard `window.postMessage`, with strict origin checking:
```javascript
addEventListener('message', event => {
  if (event.origin !== location.origin) return;
  // Deep-linking from Calendar to Finance or Kanban:
  if (event.data?.type === 'calendar-open-payment') { ... }
  if (event.data?.type === 'calendar-open-card') { ... }
  // Actions requested by AI Assistant:
  if (event.data?.type === 'lifeos-ui') { runUiAction(event.data.action); }
});
```

### 2.4 Design System & Theme Engine (`assets/tokens.css`)
- ReLife uses a cohesive, Anthropic-inspired warm stone color palette.
- Themes (`dark` and `light`) are defined via CSS variables in `assets/tokens.css` and `assets/base.css`.
- When the user toggles the theme button, `os.js` updates `document.documentElement.dataset.theme`, saves to `appStorage`, and synchronizes across all child iframes using a `MutationObserver` on each iframe's document root.

### 2.5 Global Spotlight & Quick Capture (`Cmd+K` / `Ctrl+K`)
Pressing `Cmd+K` (or `Ctrl+K`) opens the unified Spotlight bar from any tab:
- Keyboard listeners are attached to both the shell and every child iframe's document.
- Shorthand commands are submitted in the background to the Assistant's **Main** thread:
  - `20 beli kopken jago` -> Logs an expense of Rp20.000 under Makan from wallet Jago.
  - `+500 freelance bca` -> Logs income.
  - `catat: beli domain baru` -> Creates a note.
  - `goal baca 12 buku` -> Creates a goal.
  - `parkir` -> Built-in instant shortcut logging Rp2.000 transport from cash.
- Toast notifications display the execution result or an **Approval Required** button.

---

## 3. Backend Architecture & Runtime Lifecycle

### 3.1 Server Request Lifecycle
```mermaid
flowchart TD
    Client[HTTP Client / Browser / MCP] --> Entry{Route Type}
    Entry -->|Development Server| ServerPHP[server.php]
    Entry -->|Production Web Server| Nginx[Nginx / Caddy / Apache]
    
    ServerPHP --> Static[Serve Static Asset]
    ServerPHP --> APIRoute{Path matches?}
    Nginx --> APIRoute
    
    APIRoute -->|/api/v1/*| BearerAuth[lib/api_auth.php<br/>Bearer Token Check]
    BearerAuth --> APIDispatch[lib/api_router.php<br/>api_dispatch()]
    
    APIRoute -->|Browser Session| SessionAuth[auth.php<br/>life_os_require_auth()]
    SessionAuth --> CSRFCheck[life_os_require_csrf()]
    
    CSRFCheck --> Endpoints{Target Endpoint}
    Endpoints --> StatePHP[state.php / lib/state_store.php]
    Endpoints --> AssistantPHP[assistant.php / lib/assistant.php]
    Endpoints --> NotionGateways[*-notion.php]
    Endpoints --> UsersPHP[users.php]
    
    APIDispatch --> DomainLogic[lib/goals.php, tasks.php, habits.php, finance.php, notes.php]
    DomainLogic --> DB[(PostgreSQL / MySQL)]
    StatePHP --> DB
    AssistantPHP --> DB
```

### 3.2 Concurrency & Session Lock Protection
A critical pitfall in PHP applications is session lock contention:
- `session_start()` locks the user's session file until the PHP script terminates.
- In ReLife, endpoints such as `weather.php` (which can take several seconds) or `assistant.php` and `*-notion.php` (calling remote AI or Notion APIs) perform network I/O.
- **Architectural Safeguard:** Every long-running endpoint calls `session_write_close()` immediately after authentication and CSRF checks are completed. This releases the session lock and allows concurrent iframe requests (such as `/state.php`) to execute without blocking the browser.

### 3.3 State Store with Compare-And-Swap (CAS) Revisions (`lib/state_store.php`)
ReLife stores flexible application states (e.g., Focus timers, Kanban layouts, user preferences) in the `app_state` table as JSON documents keyed by `(user_id, state_key)`.
- **Revision Tracking:** Every write computes a SHA-256 hash of the content (`revision`).
- **Conflict Avoidance (CAS):** When updating a state document, the client must supply the revision hash from its last read.
- If the database revision does not match, HTTP `409 Conflict` is returned. This prevents concurrent tabs or API clients from silently overwriting each other's changes.

### 3.4 REST API & Strict Schema Validation (`lib/api_router.php`, `lib/api_response.php`)
The `/api/v1/*` endpoint offers a standalone, token-authenticated REST surface:
- **Authentication:** Independent Bearer token defined by `LIFEOS_API_TOKEN` (minimum 32 characters).
- **Strict Parameter Checking:** `api_fields($body, $allowed)` validates input payloads against a strict whitelist. Any unlisted property triggers an immediate HTTP `422 Unprocessable Entity`.
- **Standardized Response Envelopes:**
  - Success: `{ "data": ... }`
  - Error: `{ "error": { "code": "...", "message": "...", "details": {} } }`

---

## 4. Database Architecture & Dual Migration Engine

ReLife features a dual-database architecture: it natively supports **PostgreSQL 17** (the default in production VPS and Docker environments) and **MySQL 8.4 / MariaDB** (standard hosting and CI test environments).

### 4.1 Schema Migration Flow (`lib/schema.php`)
```mermaid
flowchart TD
    Connect[Database Connection Established] --> CheckDriver{PDO Driver Name}
    
    CheckDriver -->|pgsql| PGInit[life_os_schema_pgsql_init()]
    PGInit --> PGAdvisory[pg_advisory_lock()]
    PGAdvisory --> PGCreate[CREATE TABLE IF NOT EXISTS ...]
    PGCreate --> PGRecord[Record Version 9 in schema_migrations]
    PGRecord --> PGUnlock[pg_advisory_unlock()]
    
    CheckDriver -->|mysql| MyLock[GET_LOCK('lifeos_schema_...', 30)]
    MyLock --> MyVersion{Current Version < 9?}
    MyVersion -->|Yes| MyLoop[Execute Sequential Migrations 1 -> 9]
    MyLoop --> MyRecord[Insert applied version into schema_migrations]
    MyRecord --> MyRelease[RELEASE_LOCK()]
    MyVersion -->|No| MyRelease
```

### 4.2 Complete Database Table Reference

| Table Name | Primary Key | Key Columns & Indexes | Description |
| :--- | :--- | :--- | :--- |
| `app_credentials` | `credential_id` | `username`, `password_hash`, `updated_at` | Legacy root user credentials. |
| `app_users` | `id` (SERIAL) | `username` (UNIQUE), `password_hash`, `role`, `active` | Multi-user accounts with role-based access. |
| `login_throttle` | `throttle_key` | `failures`, `first_failure_at` | IP-based brute-force authentication protection. |
| `app_state` | `(user_id, state_key)` | `state_value` (JSON), `updated_at` | CAS versioned state documents for UI apps. |
| `categories` | `id` (BIGSERIAL) | `(user_id, name)` (UNIQUE) | Habit categories. |
| `habits` | `id` (BIGSERIAL) | `user_id`, `name`, `category`, `archived` | Daily trackable habits. |
| `habit_logs` | `id` (BIGSERIAL) | `(habit_id, log_date)` (UNIQUE), `done` | Daily completion check-ins for habits. |
| `habit_notion_pages` | `id` (BIGSERIAL) | `(user_id, habit_id, log_date)` (UNIQUE), `page_id`, `status` | Notion database sync mapping for daily habits. |
| `card_attachments` | `attachment_id` | `(board_id, card_id)`, `filename`, `byte_size` | File attachments attached to Kanban cards. |
| `assistant_threads` | `id` (SERIAL) | `user_id`, `title`, `updated_at` | Conversation threads (first is pinned Main). |
| `assistant_messages` | `id` (BIGSERIAL) | `thread_id`, `role`, `content`, `tool_calls`, `source` | Full conversation message history. |
| `assistant_settings` | `user_id` | `provider`, `model`, `base_url`, `api_secret`, `notion_secret`, `typesafe_secret`, `waha_secret`, `binderbyte_secret`, `confirm_mutations` | Encrypted secrets and AI configuration per user. |
| `assistant_pending` | `id` (BIGSERIAL) | `thread_id`, `tool_call_id`, `tool_name`, `arguments` | Parked mutating tool actions awaiting approval. |
| `assistant_debts` | `id` (BIGSERIAL) | `(user_id, person_key, status)`, `direction`, `amount`, `wallet` | Internal debts & loans synced with MoneyLine. |
| `assistant_recurring` | `id` (BIGSERIAL) | `(user_id, name_key)` (UNIQUE), `amount`, `wallet`, `day_of_month`, `last_charged` | Monthly recurring bills charged via cron. |
| `assistant_packages` | `id` (BIGSERIAL) | `(user_id, resi)` (UNIQUE), `courier`, `status`, `owner_name`, `notify_owner` | Waybill parcel tracking records. |

---

## 5. AI Assistant Subsystem & Preflight Pipeline

The ReLife Assistant operates a hybrid execution engine:

```mermaid
flowchart TD
    UserMsg[User Message via Chat or Cmd+K] --> JevCheck{Typesafe Key configured?}
    
    JevCheck -->|Yes| JevPreflight[lib/assistant_jev.php<br/>Query Typesafe 4-calibrated questions]
    JevCheck -->|No| InstantCheck{Instant Shortcut?}
    
    JevPreflight --> ConfCheck{Confidence >= 0.80 & Risk <= 1.75?}
    ConfCheck -->|Yes: Record Expense/Income| LedgerWrite[Execute MoneyLine Write Directly]
    ConfCheck -->|Yes: Check Balance/Query| LedgerRead[Read Wallets & Answer Instantly]
    ConfCheck -->|Yes: Manage Tasks/Habits/Debts| DirectAction[Execute Domain Action]
    
    LedgerWrite --> FastReply[Return Response: source = 'jev']
    LedgerRead --> FastReply
    DirectAction --> FastReply
    
    ConfCheck -->|No: Uncertain or High Risk| AttachHint[Attach Jev Reading as LLM System Hint]
    AttachHint --> LLMRoute
    
    InstantCheck -->|'parkir' or 'saldo'| InstantExec[Execute Built-in Shortcut]
    InstantExec --> InstantReply[Return Response: source = 'instant']
    InstantCheck -->|No| LLMRoute[Invoke General LLM Pipeline]
    
    LLMRoute --> ModelCall[lib/ai_chat.php<br/>Multi-Provider Completion with Tool Schemas]
    ModelCall --> ToolDecision{Model requested tools?}
    
    ToolDecision -->|No| FinalAnswer[Return Model Text: source = 'llm']
    ToolDecision -->|Yes| MutatingCheck{assistant_call_is_mutating?}
    
    MutatingCheck -->|Read-Only Tool| ExecTool[lib/assistant_tools.php<br/>Execute Tool Immediately]
    ExecTool --> NextTurn[Feed tool result back to Model<br/>Up to 8 steps]
    
    MutatingCheck -->|Mutating Tool & Approval Required| ParkTool[Park in assistant_pending<br/>Status = 'pending']
    ParkTool --> UIWait[Display Interactive Approval Card in UI]
    UIWait --> UserAction{User clicks?}
    UserAction -->|Approve| RunParked[Execute Tool & Resume LLM Turn]
    UserAction -->|Cancel| AbortParked[Tell LLM user rejected action]
```

### 5.1 Typesafe AI (Jev) Preflight Fast Path (`lib/assistant_jev.php`)
Typesafe AI operates as a deterministic, calibrated classification layer:
- In one fast HTTP call (~1 second), it answers 4 calibrated questions:
  1. `intent`: What does the user want? (`record_expense`, `record_income`, `check_balance`, `query_expense`, `create_task`, `manage_debt`, etc.)
  2. `is_transaction`: Did a financial transaction occur?
  3. `category`: Which budget category applies?
  4. `risk`: Calibration risk score (1.0 to 4.0).
- **Shortcuts:**
  - If confidence ≥ 0.80 and risk ≤ 1.75 with a clear wallet and amount: ReLife executes the MoneyLine ledger write directly without calling an LLM.
  - Read-only balance or spending queries are answered straight from the ledger.
  - If confidence is below threshold or the action involves complex ambiguity: the classification is passed as an advisory hint (`suggested_tool`) to the primary LLM.

### 5.2 Multi-Engine LLM Abstraction (`lib/ai_chat.php`)
ReLife normalizes interactions with diverse AI providers into a single unified interface:
- Supported backends: **OpenAI**, **Anthropic Claude**, **Google Gemini**, **9Router**, and **Ollama**.
- Tool calls returned in provider-specific structures are transformed into uniform objects:
  ```json
  {
    "text": "Optional reasoning text",
    "tool_calls": [
      { "id": "call_123", "name": "moneyline", "arguments": { "action": "add", ... } }
    ]
  }
  ```
- **Context Management:** Turns are capped at 8 steps to prevent runaway loops. Transcripts are truncated to the last 40 messages, aligning strictly to user turn boundaries. Tool outputs are truncated to 12,000 characters.

### 5.3 Safety Approval Gates
Mutating actions have real-world consequences (modifying databases, moving funds, or sending external WhatsApp messages):
- **Approval Modes:**
  1. `routine_only` (Default): Quick capture (adding tasks, goals, habits, notes, expenses) runs immediately. Deletions, cancellations, freeform Notion writes, and WhatsApp messages require approval.
  2. `everything`: Every write operation is held for approval.
  3. `never`: Automatic execution, with one critical invariant:
- **WhatsApp Invariant:** A WhatsApp message addressed to any number other than the configured `waha_owner` is **always** held for confirmation, regardless of the selected approval mode.

### 5.4 Context-Bound Secret Box (`lib/secret_box.php`)
API keys and integration tokens are never stored in plaintext:
- Encrypted using `AES-256-GCM` with authenticated additional data (AAD).
- The encryption context binds the secret to its user and field:
  ```php
  $context = 'lifeos-assistant|' . $userId . '|' . $field;
  $ciphertext = secret_box_seal($plaintextSecret, $context);
  ```
- Secrets are decrypted only in memory when executing backend API calls. They are never sent back to the browser.

---

## 6. Sub-Applications & Workspaces

### 1. Dashboard (Overview)
- **Bento Cockpit:** Renders daily focus progress, habit streaks, upcoming calendar events, recent financial activity, and Open-Meteo weather data.
- **Productivity Score:** Computes a composite score based on completed Pomodoros, habit check-ins, and closed tasks.

### 2. Focus Workstation
- **Pomodoro Engine:** 25-minute focus intervals, 5-minute short breaks, and 15-minute long breaks across 4-session cycles.
- **Drift Compensation:** Compensates for background browser tab throttling by calculating elapsed time from wall-clock timestamps (`Date.now()`).
- **Visuals:** Canvas letter-glitch effect and dynamic sky gradient reflecting solar time.

### 3. Finance & MoneyLine
- **Ledgers:** Bi-directional sync with Notion **MoneyLine** database.
- **Capabilities:** Tracking wallets (Cash, Bank, E-Wallets), categorized expenses, incomes, balance reconciliation, and inter-wallet transfers with admin fees.
- **Obligations:** Tracks debts, credit agreements, and recurring monthly subscriptions.

### 4. Task Workspace
- **Notion Synchronized Tasks:** Grouped by Today, Upcoming, and Completed.
- **Optimistic UI:** Renders immediately from `localStorage` (`lifeos_state_cache_tasks`) and syncs mutations in the background. Failed writes automatically roll back.

### 5. Kanban Workspace
- **Multi-Board Management:** Custom workflow columns, drag-and-drop card ordering, label filtering, and checklists.
- **Attachments:** Files uploaded to Kanban cards are stored in `/data/attachments` and tracked in `card_attachments`.
- **Card-to-Goal Promotion:** Single-click conversion of Kanban cards into SMART goals.

### 6. Calendar Workspace
- **Unified Timeline:** Aggregates Notion schedule events, dated Kanban tasks, and financial payment dues.
- **Deep Linking:** Clicking any entry opens the corresponding record directly inside its parent workspace.

### 7. Goals & Habittify
- **SMART Goals:** Structured goals with measurable targets, target deadlines, and progress metrics.
- **Habit Grid:** Daily completion logs, current streaks, and monthly heatmap consistency visualizers.

### 8. Notepad & Notes
- **Notepad:** Markdown workspace supporting bi-directional Notion database sync, tagging, and automated bidirectional RTL/LTR text detection.
- **Sticky Notes:** Quick-capture freeform notes with color coding and canvas positioning.

### 9. Settings & Preferences
- Configuration of user credentials, profile information, currency preferences, AI providers, Notion tokens, WAHA gateway credentials, and theme options.

---

## 7. External Integrations & Scheduled Workers

### 7.1 Notion Integration (`lib/notion_client.php`)
- Built for Notion API version **2025-09-03**.
- Databases are treated as **data sources** (`/data_sources/<id>`).
- Supports rich querying, filter chaining, page property updates, and block content appending.

### 7.2 WAHA Gateway (`lib/waha_client.php`)
- Connects to a self-hosted [WAHA](https://waha.devlike.pro) (WhatsApp HTTP API) instance.
- Sends formatted notifications and parcel status updates.
- All outbound messages strictly enforce the approval gate.

### 7.3 Scheduled CLI Cron Workers (`tools/`)
Because ReLife avoids heavy resident daemon processes, scheduled jobs are designed to run via standard cron:

```cron
# Charge recurring bills at 07:30 daily
30 7 * * * php /path/to/relife/tools/charge-recurring.php

# Sync habit check-ins to Notion every hour
0 * * * * php /path/to/relife/tools/sync-habits-notion.php
```

- **Idempotency Safeguard:**
  - `charge-recurring.php` records charges by claiming the bill in `assistant_recurring.last_charged` (`YYYY-MM`) within a database transaction prior to writing to Notion.
  - `sync-habits-notion.php` records synced pages in `habit_notion_pages` with unique constraints on `(user_id, habit_id, log_date)` to prevent duplicate rows.

### 7.4 VPS Deployment & Auto-Rollback (`tools/deploy-vps.sh`)
An atomic deployment script for remote production servers:
1. Performs static PHP syntax linting on the local machine.
2. Synchronizes files via `rsync` (strictly excluding `.env`, SQLite files, and local fixtures).
3. Connects over SSH, executes a database backup, rebuilds the Docker container (`Dockerfile.vps`), and re-launches the application.
4. Validates health status against `/login.php`. If the container fails to become healthy within the start period, the script automatically rolls back to the previous deployment.

---

## 8. Verification & Quality Standards

ReLife maintains rigorous automated test suites that run without requiring external cloud services:

```bash
# 1. Run all standalone PHP unit and integration tests
php tests/assistant_test.php && php tests/api_test.php \
  && php tests/obligations_test.php && php tests/kanban_goal_test.php \
  && php tests/credentials_test.php && php tests/logout_test.php && php tests/proxy_test.php \
  && php tests/habittify_logs_test.php && php tests/habittify_rollback_test.php \
  && php tests/notepad_main_test.php && php tests/notepad_notion_test.php && php tests/habit_notion_test.php

# 2. Run Node.js tests (browser script syntax, timer drift, security headers)
node --test tests/*.test.mjs

# 3. Lint all PHP files
git ls-files '*.php' | xargs -n 1 php -l
```
