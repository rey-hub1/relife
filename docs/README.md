# ReLife Documentation

Welcome to the comprehensive documentation for **ReLife**, the self-hosted personal operating system.

---

## Technical Documentation Index

| Guide | Description | Key Topics |
| :--- | :--- | :--- |
| **[System Architecture](architecture.md)** | Complete technical blueprint of ReLife. | Micro-frontend shell, PHP runtime, dual database migrations (PostgreSQL/MySQL), Jev preflight, AI assistant loop, CAS state engine, security model. |
| **[AI Assistant & Tools](assistant.md)** | Deep dive into the native AI assistant and integrations. | Typesafe AI (Jev) preflight, Notion sync, MoneyLine ledger, debts, recurring bills, parcel tracking, WhatsApp gateway (WAHA), safety approval gates. |
| **[API Reference](api.md)** | REST API specification for external clients and MCP. | Bearer token authentication, `/api/v1/*` endpoints, JSON envelopes, input validation, concurrency and state locks. |
| **[Development Guide](development.md)** | Local environment setup, test runners, and coding standards. | Local PHP dev server (`PHP_CLI_SERVER_WORKERS`), automated test suites, script syntax verification, testing without external services. |
| **[Deployment Guide](deployment.md)** | Production setup with Docker and VPS. | Docker Compose, PostgreSQL 17, Caddy & Nginx reverse proxies, SSL/TLS, database backups, automated VPS deployment script. |
| **[Accounts & Security](accounts.md)** | User authentication, identity isolation, and credentials. | Session management, password hashing, brute-force throttling, multi-user workspace separation, secret encryption (AES-256-GCM). |
| **[Financial Commitments](financial-commitments.md)** | Managing debts, recurring bills, and installment obligations. | Owed to me vs I owe balances, split bills, recurring cron charges, MoneyLine synchronization. |
| **[Troubleshooting](troubleshooting.md)** | Solutions for common setup and operational issues. | Session lock contention, CSRF mismatches after login, Notion API connection debugging, database migration recovery. |
| **[Data Ownership](ownership.md)** | The philosophy behind ReLife's local-first architecture. | Zero SaaS lock-in, open formats, private storage sovereignty. |

---

## AI Agent & Developer Guidelines

If you are working with an AI coding assistant (Claude Code, Cursor, Windsurf, Copilot):
- **[CLAUDE.md](../CLAUDE.md)**: Rules, commands, and hard pitfalls tailored for Claude Code and Anthropic tooling.
- **[AGENTS.md](../AGENTS.md)**: Operational instructions, AI model switches, and commands (in Indonesian).
- **[.cursorrules](../.cursorrules)**: Fast rules reference for Cursor IDE.
