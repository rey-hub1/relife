<div align="center">

# ReLife

**A self-hosted dashboard for habits, goals, focus, tasks, and personal finance.**

*Built upon and adapted from the open-source [LifeOS](https://github.com/edrisranjbar/lifeos) project by [Edris Ranjbar](https://github.com/edrisranjbar).*

Run a Pomodoro timer, plan work on Kanban boards, track spending, and sync notes or tasks with Notion. The optional AI assistant can read and update workspace data through configured tools.

[![Based on LifeOS](https://img.shields.io/badge/based%20on-edrisranjbar%2Flifeos-6366f1?logo=github)](https://github.com/edrisranjbar/lifeos)
[![MIT License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![PHP 8.1+](https://img.shields.io/badge/PHP-8.1%2B-777bb4?logo=php&logoColor=white)](#quick-start)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](#quick-start)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-14%2B-4169E1?logo=postgresql&logoColor=white)](#quick-start)
[![MySQL](https://img.shields.io/badge/MySQL-8.0%2B-4479A1?logo=mysql&logoColor=white)](#quick-start)
[![Docker](https://img.shields.io/badge/Docker-compose_up-2496ed?logo=docker&logoColor=white)](#quick-start)
[![MCP Server](https://img.shields.io/badge/MCP-15_Tools-39e6ad?logo=anthropic&logoColor=black)](#talk-to-relife-with-ai-mcp)

<br>

**[Quick Start](#quick-start)** · **[Architecture](#architecture--codebase-map)** · **[Workspaces](#workspaces--features)** · **[Screenshots](#app-screenshots)** · **[AI Assistant & MCP](#talk-to-relife-with-ai-mcp)** · **[Notion Sync](#notion-integration)** · **[API](#api--integrations)** · **[Contributing](#contributing)** · **[Credits & Attribution](#credits--attribution)**

<br>

<img src="docs/media/demo.gif" alt="ReLife Demo: ticking a habit, asking the AI assistant to log an expense, and seeing real-time updates" width="100%">

</div>

<br>

---

## Why ReLife?

Most productivity setups end up fragmented across a dozen disconnected apps: a to-do list here, a habit tracker on your phone, spreadsheets for monthly budgeting, a Pomodoro timer tab, and scattered Markdown notes. None of them share context, and your data is locked behind recurring subscriptions.

**ReLife brings your entire life workflow together into a single, cohesive, self-hosted system:**

- 🎯 **Connected Ecosystem:** Daily habits drive SMART goal milestones, Kanban tasks show up directly on the calendar, and your daily productivity score brings everything into focus.
- 🤖 **Native AI Assistant:** An intelligent agent equipped with tools to read your dashboard, create tasks, log expenses, manage debts, and search notes. Designed with an explicit **approval gate** for safe mutations.
- ⚡ **Zero-Build Vanilla Architecture:** Blazing-fast performance without frontend bundles, npm build steps, or heavyweight frameworks. Clean HTML5, CSS tokens, and Vanilla ES modules.
- 🔄 **Notion Two-Way Sync:** Seamlessly sync your Notion Task Database, MoneyLine ledgers, and Notion notes with automatic RTL/LTR detection.
- 🔒 **Self-hosted:** Run ReLife on your hardware or VPS with PostgreSQL or MySQL. The server encrypts saved integration secrets. Optional services such as Notion and AI providers receive data when you use features that call them.
- 🔌 **Model Context Protocol (MCP):** Connect Claude Desktop, Cursor, or any MCP client directly to ReLife through 15 pre-built tools.

---

## Workspaces & Features

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/media/dashboard.webp">
  <source media="(prefers-color-scheme: light)" srcset="docs/media/dashboard-light.webp">
  <img src="docs/media/dashboard.webp" alt="ReLife Overview Dashboard" width="100%">
</picture>

<br>

| Workspace | Description & Capabilities |
| :--- | :--- |
| **📊 Overview** | Bento-style dashboard featuring a live daily productivity score, active focus sessions, habit trends, finance totals, quick capture, and weather forecasts. |
| **🤖 Assistant** | Interactive AI assistant that chats naturally, runs multi-step tool calls, and queries both internal data and external Notion pages. Read actions run immediately; destructive writes require your one-click approval. |
| **⏱️ Focus** | Pomodoro workstation with 25/5/15 intervals, daily cycle tracking, ambient audio, LetterGlitch animations, and background-throttling compensation. |
| **💳 Finance** | Ledger for monthly spending, income streams, cash balances, and financial obligations (debt/loan installments and recurring subscriptions). |
| **🌱 Growth & Goals** | SMART goals categorized across key life dimensions. Track progress automatically and create scheduled recurring habits synced to daily tasks. |
| **📋 Kanban** | Multi-board project kanban with drag-and-drop, label filtering, checklists, file attachments, and one-click card conversion into goals. |
| **✅ Task** | Everyday to-dos synchronized with your Notion Task Database. Grouped by Today, Upcoming, and Completed with full undo support. |
| **📅 Calendar** | Consolidated monthly and timeline view displaying scheduled events, dated tasks, and financial commitments in one place. |
| **🎬 Films** | Personal watchlist & cinema journal connected to TMDB with rating notes and poster views. |
| **📝 Notepad & Notes** | Notion-backed Markdown editor with live preview, auto RTL/LTR language detection, plus lightweight sticky notes for quick brain dumps. |
| **⚙️ Settings** | Theme customization (Dark / Light Anthropic-inspired palettes), currency selector, notification triggers, and AI model / provider configuration. |

<br>

### App Screenshots

<div align="center">

| 📊 Overview Dashboard | ⏱️ Focus Workstation |
| :---: | :---: |
| <img src="docs/media/dashboard.webp" width="100%" alt="Overview Dashboard"> | <img src="docs/media/focus.webp" width="100%" alt="Focus Workstation"> |

| 💳 Finance & E-Wallets | 📋 Kanban Workspace |
| :---: | :---: |
| <img src="docs/media/finance.webp" width="100%" alt="Finance Ledger"> | <img src="docs/media/kanban.webp" width="100%" alt="Kanban Workspace"> |

| 🤖 AI Assistant Cockpit | 🎬 Films Journal |
| :---: | :---: |
| <img src="docs/media/assistant.webp" width="100%" alt="AI Assistant Cockpit"> | <img src="docs/media/films.webp" width="100%" alt="Films Journal"> |

| ✅ Notion Task Management | 🌱 Growth & Goals |
| :---: | :---: |
| <img src="docs/media/task.webp" width="100%" alt="Task Management"> | <img src="docs/media/goals.webp" width="100%" alt="Growth & Goals"> |

| 📅 Calendar Schedule | 📝 Notepad & Notes |
| :---: | :---: |
| <img src="docs/media/calendar.webp" width="100%" alt="Calendar Schedule"> | <img src="docs/media/notes.webp" width="100%" alt="Notes & Notepad"> |

</div>

---

## Quick Start

The Docker Compose setup starts ReLife with its database. PHP and Node.js setups use a database you configure separately.

### 1. Using Docker Compose (Recommended)

```bash
# Clone the repository
git clone https://github.com/rey-hub1/relife.git
cd relife

# Copy and configure environment variables
cp .env.example .env

# Launch containers (Web App + Database)
docker compose up -d
```

Open [http://localhost:8080](http://localhost:8080) and sign in using the credentials defined in `.env`.

> [!TIP]
> Database data, uploads, and sessions persist in dedicated Docker volumes across restarts and updates.

---

### 2. Local PHP Setup

**Requirements:**
- PHP 8.1+ with extensions: `pdo_pgsql` / `pdo_mysql`, `curl`, `mbstring`
- PostgreSQL 14+ or MySQL 8.0+

```bash
# Clone and enter directory
git clone https://github.com/rey-hub1/relife.git
cd relife

# Create your configuration
cp config.example.php config.php
```

Edit `config.php` with your database credentials, then start the development server:

```bash
# Set worker count for smooth concurrent requests
PHP_CLI_SERVER_WORKERS=4 php -S localhost:8000 -t public_html server.php
```

Open [http://localhost:8000](http://localhost:8000). Tables and migrations will automatically initialize on first launch.

---

### 3. Node.js & Express Setup

The Express backend uses PostgreSQL and Node.js 20 or later. Configure its database connection with `RELIFE_DB_HOST`, `RELIFE_DB_PORT`, `RELIFE_DB_NAME`, `RELIFE_DB_USER`, and `RELIFE_DB_PASSWORD` in `.env`. Set `RELIFE_SECRET_KEY` for session signing.

```bash
npm ci
npm run dev
```

Open [http://localhost:8000](http://localhost:8000) unless you set `PORT` or `RELIFE_PORT`.

---

## AI Assistant & LLM Configuration

ReLife features a built-in AI agent capable of managing your schedule, capturing notes, adding expenses, and triggering focus timers.

You can configure models via **Settings → Assistant** inside the app, or in `.env` / `config.php`:

```yaml
provider: openai_compatible   # openai_compatible | anthropic | gemini
base_url: http://127.0.0.1:20128/v1
model: main2
```

### Compatible Providers:
- **Local LLMs:** Ollama, 9Router, LocalAI, vLLM, LM Studio.
- **Cloud Providers:** Anthropic Claude (Claude 3.5 Sonnet / Haiku), OpenAI (GPT-4o), Google Gemini.

### Safety by Design (Approval Gate):
ReLife treats mutating actions (deleting cards, adding financial transactions, modifying notes) with caution:
- **Read operations** (queries, searches, summaries) execute instantly.
- **Write operations** enter a `pending` state and display an interactive approval card in the chat. Nothing changes until you click **Approve**.

---

## Talk to ReLife with AI (MCP)

ReLife ships with a dedicated [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server providing **15 tools** for Claude Desktop, Cursor, Windsurf, or Claude Code.

### Claude Desktop Configuration

Add ReLife to your `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "relife": {
      "command": "node",
      "args": ["/path/to/relife/mcp/src/index.js"],
      "env": {
        "RELIFE_BASE_URL": "http://localhost:8000",
        "RELIFE_API_TOKEN": "your-dedicated-api-token-min-32-chars"
      }
    }
  }
}
```

Now you can prompt Claude in plain English:
> *"What habits are pending today?"*
> *"Create a SMART goal: Launch open-source project by next Friday."*
> *"Log an expense of $15 for lunch under Food & Dining."*

---

## Notion Integration

Connect ReLife to your Notion workspace for bi-directional synchronization:

1. Create an internal integration token at [notion.so/my-integrations](https://www.notion.so/my-integrations).
2. Share your databases with your integration:
   - **Task Database** (due dates, status, priorities)
   - **Notes Database** (Markdown pages, tagged notes)
   - **MoneyLine** (wallet balances, transaction logs)
3. Enter your Notion Token in **Settings → Assistant** or set `RELIFE_NOTION_TOKEN` in your environment.

---

## Architecture & Codebase Map

> [!NOTE]
> For an in-depth technical blueprint detailing the micro-frontend lifecycle, dual database migrations, CAS state engine, and the Jev AI preflight pipeline, see **[System Architecture](docs/architecture.md)**. All project guides are indexed in the **[Documentation Index](docs/README.md)**.

```text
relife/
├── public_html/          # Frontend shell and iframe workspaces
│   ├── assets/           # Shared CSS design tokens, components, and router
│   ├── assistant/        # AI Assistant chat interface
│   ├── calendar/         # Unified calendar app
│   ├── films/            # Personal watchlist and cinema journal
│   ├── finance/          # Cashflow & obligations interface
│   ├── goals/            # SMART goals and scheduled habit creation
│   ├── kanban/           # Multi-project Kanban board
│   ├── notepad/          # Notion-synced Markdown workspace
│   ├── notes/            # Sticky notes workspace
│   ├── task/             # Notion tasks manager
│   └── settings/         # Configuration and preferences
├── lib/                  # PHP domain logic and API handlers
│   ├── api_router.php    # Central domain dispatcher
│   ├── assistant.php     # AI loop, approval gate, and conversation threads
│   ├── assistant_tools.php# Tool definitions and execution schemas
│   ├── notion_client.php # Notion API client (data sources & pages)
│   └── secret_box.php    # AES-256-GCM secret encryption
├── src/                  # Node.js Express backend alternative
├── mcp/                  # Stdio Model Context Protocol (MCP) server
├── tests/                # Automated PHP and Node.js test suites
├── docker-compose.yml    # Container orchestration
└── server.php            # Development router
```

---

## Testing & Quality Assurance

ReLife includes comprehensive test coverage across backend domain APIs, security assertions, and frontend parsers:

```bash
# Run PHP test suite
php tests/assistant_test.php && php tests/api_test.php \
  && php tests/obligations_test.php && php tests/kanban_goal_test.php \
  && php tests/credentials_test.php && php tests/logout_test.php

# Run Node.js & browser script parser tests
npm test

# Lint all PHP files
git ls-files '*.php' | xargs -n 1 php -l
```

---

## Contributing

Contributions are welcome! Whether you are reporting a bug, adding new workspace capabilities, improving documentation, or optimizing performance:

1. **Fork the Repository:** Create your own branch (`git checkout -b feature/amazing-feature`).
2. **Make Your Changes:** Follow the existing coding style (Vanilla ES modules, secure backend practices).
3. **Run the Test Suite:** Ensure all PHP and Node tests pass without errors.
4. **Submit a Pull Request:** Open a PR against the `main` branch with a clear description of your changes.

Check out [`CONTRIBUTING.md`](CONTRIBUTING.md) for deeper technical guidelines.

---

## Security & Disclosures

- If you discover a security vulnerability, please do not open a public issue. Submit a private advisory via GitHub's [Security Tab](https://github.com/rey-hub1/relife/security).
- API keys, passwords, and Notion tokens are sealed using AES-256-GCM and never exposed to the browser interface.

---

## Credits & Attribution

ReLife is built upon and inspired by the original [LifeOS](https://github.com/edrisranjbar/lifeos) project created by [Edris Ranjbar](https://github.com/edrisranjbar) ([@edrisranjbar](https://github.com/edrisranjbar)).

Key upstream highlights and appreciation:
- **Original Architecture & Concept:** Edris Ranjbar designed the foundational architecture, modular productivity workspaces, and self-hosted philosophy of LifeOS.
- **Upstream Repository:** [https://github.com/edrisranjbar/lifeos](https://github.com/edrisranjbar/lifeos)
- **License:** The original project and this derivative work are licensed under the [MIT License](LICENSE).

Huge thanks to Edris and the open-source community for their excellent foundational work!

---

## License

This project is open-source software licensed under the [MIT License](LICENSE).
Feel free to use, modify, self-host, and contribute back to the project.

<br>

<div align="center">

**If ReLife helps you bring focus and calm to your life, give it a ⭐ on GitHub!**

</div>
