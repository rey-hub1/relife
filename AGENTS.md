# AGENTS.md — ReLife

Panduan untuk agent (dan manusia) yang mengerjakan repo ini. Bahasa: Indonesia, singkat, praktis.

ReLife = OS pribadi berbasis PHP 8.5 + Postgres 17 (dengan kompatibilitas MySQL 8.4). `public_html/index.html` adalah shell yang memuat
tiap app sebagai iframe same-origin (`#assistant`, `#dashboard`, `#focus`, `#finance`, `#task`, `#kanban`, `#calendar`, `#goals`, `#notes`, `#notepad`, `#settings`). Backend domain
ada di `lib/`, satu-satunya jalur HTTP domain publik adalah `lib/api_router.php`.

---

## Model & koneksi AI

Ini blok yang perlu kamu ubah kalau mau ganti model. Nilainya sama persis dengan yang dipakai
Assistant di runtime.

```yaml
provider: openai_compatible
base_url: http://127.0.0.1:20128/v1
model: main2
notion_version: 2025-09-03
```

**Cara ganti model — pilih salah satu:**

1. **Paling cepat:** ubah baris `model:` di blok `yaml` di atas, lalu jalankan
   `php tools/apply-agent-config.php`. Skrip itu membaca blok ini dan menyimpannya lewat jalur
   simpan aplikasi (rahasia tetap tersegel).
2. **Lewat UI:** Settings → Assistant di app, lalu ubah model di sana.

> **Nilai tersimpan di DB menang atas nilai di file ini.** `lib/assistant.php` membaca
> `assistant_settings` dulu, baru jatuh ke environment. Jadi mengubah blok di atas saja tidak
> berpengaruh sampai salah satu dari dua langkah di atas dijalankan. Urutan resolusi lengkap ada di
> `assistant_config()` (`lib/assistant.php`).

Ganti model tanpa kehilangan API key: pakai langkah 1 atau 2. `php tools/apply-agent-config.php`
hanya menimpa provider/base_url/model/notion_version — key dan token yang sudah tersimpan
tidak direset.

### Di mana rahasianya tinggal

| Rahasia | Sumber lokal | Tersimpan di |
| --- | --- | --- |
| API key 9Router / LLM | `~/.hermes/.env` → `NINEROUTER_API_KEY` | kolom `assistant_settings.api_secret` (AES-256-GCM) |
| Token Notion | `~/.hermes/.env` → `NOTION_TOKEN` | kolom `assistant_settings.notion_secret` |
| Key Typesafe AI (Jev) | `~/.hermes/.env` → `TYPESAFE_API_KEY` | kolom `assistant_settings.typesafe_secret` |
| Token WAHA (WhatsApp) | `~/.hermes/.env` → `WAHA_API_KEY` | kolom `assistant_settings.waha_secret` |
| Key Binderbyte (Resi) | `~/.hermes/.env` → `BINDERBYTE_API_KEY` | kolom `assistant_settings.binderbyte_secret` |

Rahasia **tidak pernah** masuk repo, tidak masuk `AGENTS.md`, dan tidak pernah dikirim balik ke
browser: `assistant_settings_view()` hanya mengembalikan boolean `hasKey` / `hasN8nToken` /
`hasNotionToken` / `hasTypesafeKey` / `hasWahaKey` / `hasBinderbyteKey`. Penyegelannya di `lib/secret_box.php`, konteksnya `lifeos-assistant|<user_id>|<field>`.

### Fallback environment

Semua nilai di blok atas juga bisa datang dari environment. `life_os_setting()` di
`lib/runtime_config.php` membaca `getenv()` dulu, lalu `config.php`.
Kunci yang dikenali didokumentasikan di `.env.example`:

```
LIFEOS_ASSISTANT_PROVIDER       LIFEOS_NOTION_TOKEN
LIFEOS_ASSISTANT_MODEL          LIFEOS_NOTION_VERSION
LIFEOS_ASSISTANT_BASE_URL       LIFEOS_TYPESAFE_API_KEY
LIFEOS_ASSISTANT_API_KEY        LIFEOS_WAHA_URL / LIFEOS_WAHA_SESSION / LIFEOS_WAHA_API_KEY / LIFEOS_WAHA_OWNER
```

`base_url` harus `https://`, kecuali host-nya `localhost`/`127.0.0.1` — `ai_base_url()` menolak
`http://` ke host lain. Jadi 9Router lokal `http://127.0.0.1:20128/v1` valid apa adanya.

---

## Peta cepat repo

| Path | Isi |
| --- | --- |
| `server.php` | router dev server. Tiap endpoint = blok `if ($relativePath === '...')`. Tambah route di sini. |
| `auth.php` | sesi + `life_os_require_auth()` + `life_os_require_csrf()`. Endpoint browser WAJIB cek CSRF untuk write. `session_regenerate_id(true)` dipanggil saat login. |
| `db.php` | `life_os_db()` (singleton PDO) + `life_os_migrate()`. |
| `lib/api_response.php` | `api_json/api_error/api_fields/api_text/api_date/api_enum/api_number/api_list`. `api_fields()` menolak field tak dikenal. |
| `lib/api_router.php` | `api_dispatch($db, $method, $path, $body, $query)` — satu-satunya jalur domain (goals/tasks/habits/finance/notes). |
| `lib/state_store.php` | dokumen JSON di tabel `app_state` per `(user_id, state_key)` dengan revision CAS. |
| `lib/schema.php` | `LIFE_OS_SCHEMA_VERSION = 11` + migrasi. **DUA jalur terpisah** (`pgsql_init` & MySQL migrations). |
| `lib/ai_chat.php` | `ai_chat_completion()` — menormalkan Anthropic/Gemini/OpenAI jadi `{text, tool_calls[]}`. Jangan bikin loop per-provider. |
| `lib/assistant.php` | agent loop, settings, approval gate, threads, dan dispatch turn. |
| `lib/assistant_jev.php` | Typesafe AI (Jev) preflight classifier: jalan cepat tanpa LLM untuk intent berbobot pasti (confidence 0.80+). |
| `lib/assistant_tools.php` | definisi tool + eksekusinya (`lifeos_*`, `notion_*`, `moneyline`, `debts`, `recurring`, `packages`, `schedule`, `whatsapp`). |
| `lib/assistant_ledger.php` | Ledger MoneyLine di Notion (8 action: add, recent, balances, query, transfer, reconcile, update, cancel). |
| `lib/assistant_debts.php` | Penyimpanan utang-piutang lokal di tabel `assistant_debts`, tersinkron ke baris balance MoneyLine. |
| `lib/notion_client.php` | klien Notion. Versi API 2025-09-03 → database diakses sebagai **data source** (`/data_sources/<id>`). |
| `public_html/index.html` | shell: `<iframe id="..." data-src="...">` per app + Pomodoro focus workspace. |
| `public_html/assets/os.js` | `route()` — daftar id app di-hardcode **di dua tempat** (pemilihan id + loop `hidden`). App baru harus masuk keduanya + link nav, dan naikkan `?v=` asetnya (shell tidak hot-reload). |
| `tools/deploy-vps.sh` | deploy atomik ke VPS dengan rsync, verifikasi syntax PHP, backup database remote, dan rollback otomatis. |

### Tabel `assistant_settings`

Satu baris per user. Kolom: `provider`, `model`, `base_url`, `api_secret`,
`notion_secret`, `notion_version`, `confirm_mutations`, `system_prompt`, `enabled_tools`,
`typesafe_secret`, `waha_url`, `waha_session`, `waha_secret`, `waha_owner`, `binderbyte_secret`.

`enabled_tools` kosong = semua tool aktif. `confirm_mutations = 1` = semua tool bertanda write
ditahan untuk di-approve.

---

## Aturan: pitfall yang sudah memakan waktu

- **`api_fields()` menolak `action`.** Body aksi membawa `action` di jalur yang sama, jadi
  `unset($body['action'])` dulu sebelum validasi (lihat `assistant_save_settings()`).
- **`properties` kosong di JSON Schema tool harus `(object) []`.** Array PHP kosong di-encode
  jadi `[]`, dan provider menolak (harus object). Lihat `$schema` di `lib/assistant_tools.php`.
- **Task goal vs kanban.** `tasks_validate()` menuntut `board_id`/`column_id` kalau
  `source=kanban`, dan `tasks_api()` menolak field itu kalau `source=goal`. Kirim HANYA kontainer
  yang relevan — string kosong untuk yang lain = error validasi.
- **CSRF setelah login.** `life_os_login()` memanggil `session_regenerate_id(true)`, jadi iframe
  yang sudah dimuat sebelum login memegang token usang. `Invalid request token` dari iframe
  biasanya artefak ini, bukan bug app — muat ulang penuh (about:blank → URL). Token segar bisa
  diambil dari `state.php` (field `csrf`).
- **Setting boolean ditulis eksplisit.** Simpan sebagai int ke kolom, dan baca dengan
  `array_key_exists` supaya klien lama yang tidak mengirim field tidak mematikan perilaku
  (contoh: `confirm_mutations` di `assistant_save_settings()`).
- **Jangan tulis rahasia dengan SQL mentah.** `api_secret`/`notion_secret`/`typesafe_secret`/`waha_secret` harus
  lewat `secret_box_seal()` dengan konteks `lifeos-assistant|<user_id>|<field>`, kalau tidak
  round-trip `assistant_secret()` gagal dan setting tampak kosong.
- **Dua jalur migrasi.** Tabel/kolom baru harus masuk blok `pgsql_init` (CREATE TABLE IF NOT EXISTS,
  jalan tiap connect) **dan** array migrasi MySQL bernomor di `lib/schema.php`. Hanya satu = rusak di driver lain. `LIFE_OS_SCHEMA_VERSION` saat ini bernilai **9**.
- **Endpoint lambat menahan seluruh app.** Dua penyebab, keduanya perlu ditutup: `php -S` tanpa
  `PHP_CLI_SERVER_WORKERS` hanya melayani satu request sekali, dan `session_start()` mengunci file
  sesi sampai request selesai. Endpoint yang memanggil layanan luar (`weather.php`: sampai 12 dtk;
  `assistant.php`, `*-notion.php`: lebih lama lagi) harus memanggil `session_write_close()` begitu
  auth selesai. Kalau tidak, `/state.php` yang ditunggu tiap iframe ikut antre dan app tampak macet.
- **Task tampil dari cache, lalu divalidasi ke Notion.** Notion butuh >1 dtk per daftar, jadi
  `task/static/app.js` menggambar salinan terakhir dari `localStorage` (`lifeos_state_cache_tasks`)
  dan memanggil `/task-notion.php` di latar. Halaman login menghapus semua kunci berawalan
  `lifeos_state_cache` (supaya salinan tidak bocor ke akun lain) — jangan ganti awalan itu. Edit
  tampil optimistis, dikirim berurutan, dan dibatalkan sendiri kalau Notion menolak; hasil refresh
  yang bersilangan dengan edit dibuang. `task/index.html` dan `app.js` harus berpasangan:
  `app.js` yang memakai ID yang tidak ada di HTML melempar error dan halaman macet di skeleton. Field tanggal memakai `.date-field`: `app.js` (`syncDate`/`setDate`) mengatur `data-empty` supaya "dd/mm/yyyy" bawaan browser tersembunyi — isi input tanggal lewat `setDate()`, bukan `.value =`.
- **Overview (dashboard) dibangun di JS, dan versinya berantai.** Markup-nya ada di `mountDashboard()` (`assets/dashboard.js`), bukan di HTML. Ubah `dashboard.css` atau `weather.js` → naikkan `?v=` di `dashboard.js`; ubah `dashboard.js` → naikkan di `os.js`; ubah `os.js` → naikkan di `index.html`. Satu mata rantai terlewat = browser memakai salinan lama (aset ber-`?v=` di-cache setahun). Isi bar progres lewat `--p` (skala 0..1), bukan `width`; teks grafik digambar dalam piksel di lebar kotaknya dan digambar ulang oleh `ResizeObserver`.
- **Approval gate per-panggilan, bukan per-tool.** Tool campuran (`lifeos_habits` bisa list dan
  complete, `moneyline` bisa add dan query) kena prompt di jalur baca kalau memakai flag di level tool. Pakai
  `assistant_call_is_mutating($name, $arguments)` + `ASSISTANT_READ_ACTIONS`.
- **WhatsApp Approval ketat.** Pesan WhatsApp ke nomor SELAIN nomor sendiri (`waha_owner`) SELALU ditahan untuk approval terlepas dari mode approval (`routine_only`, `everything`, bahkan `never`).

---

## Referensi perintah

```bash
# Dev server (port 8000, tapi host harus 'localhost' — 127.0.0.1 tidak resolve).
# PHP_CLI_SERVER_WORKERS wajib: tanpa itu `php -S` satu thread dan satu request lambat menahan semua.
PHP_CLI_SERVER_WORKERS=4 php -S localhost:8000 -t public_html server.php

# Uji end-to-end lewat HTTP butuh sesi + CSRF:
#   1) POST /login.php (username/password dari config.php)
#   2) GET  /state.php  → ambil field "csrf"
#   3) POST /assistant.php dengan header X-CSRF-Token
#      body: {"action":"new_thread","title":"..."} lalu {"action":"send","thread":<id>,"message":"..."}
# Responsnya dibungkus {"data": ...}.

# Test mandiri yang jalan tanpa layanan eksternal (WAJIB lolos semua)
php tests/assistant_test.php && php tests/api_test.php \
  && php tests/obligations_test.php && php tests/kanban_goal_test.php \
  && php tests/credentials_test.php && php tests/logout_test.php && php tests/proxy_test.php \
  && php tests/habittify_logs_test.php && php tests/habittify_rollback_test.php \
  && php tests/notepad_main_test.php && php tests/notepad_notion_test.php && php tests/habit_notion_test.php

# Test browser script parsing & header security via Node.js
node --test tests/*.test.mjs

# Lint semua file PHP yang dilacak git
git ls-files '*.php' | xargs -n 1 php -l

# Terapkan blok model di atas ke settings tersimpan
php tools/apply-agent-config.php

# Deploy ke VPS (remote PostgreSQL build & auto-rollback)
tools/deploy-vps.sh --dry-run
tools/deploy-vps.sh
```

Beberapa test butuh layanan eksternal dan **gagal by design** tanpa itu (bukan regresi):

- `tests/migrations_test.php` butuh MySQL sekali pakai: `php tests/migrations_test.php <PORT>`
  (di CI dipakai port 3308 + `LIFEOS_TEST_DB_PASSWORD`).
- `tests/api_mysql_test.php` butuh fixture di `.secrets/api-test-context.json`; skrip ini
  menolak jalan tanpa fixture itu.
- `vendor/bin/phpunit` butuh `composer install` dulu (tidak ada `vendor/` di checkout ini).

---

## Alur kerja Assistant & Jev Preflight

1. `POST assistant.php {"action":"send","thread":N,"message":"..."}` → `assistant_run_turn()`.
2. **Jev Preflight (Fast Path):** Jika `typesafe_secret` terpasang, sistem meminta probabilitas 4 pertanyaan ke Typesafe AI.
   - Jika intent jelas (catat pengeluaran/pemasukan, cek saldo, rincian biaya) dengan confidence ≥ 0.80 dan risk ≤ 1.75:
     - Dieksekusi langsung tanpa panggil LLM, jawaban instan (`source = 'jev'`).
   - Jika shortcut lokal (misal: "parkir", "saldo"): dieksekusi tanpa AI sama sekali (`source = 'instant'`).
3. **LLM Path:** Jika pesan ambigu atau butuh penalaran:
   - Loop sampai `ASSISTANT_MAX_STEPS` (8): model dipanggil dengan schema tool dari `assistant_tool_schemas($config['enabled_tools'])`.
   - Tool bertanda write saat mode approval menuntutnya, **diparkir** di tabel `assistant_pending` (tidak dieksekusi) dan status turn jadi `pending`. UI lalu memanggil `{"action":"approve"}`.
   - Tool baca langsung jalan lewat `assistant_run_tool()`, diarahkan ke `lib/api_router.php` atau klien Notion.

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:46cd31e7 -->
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
   bd dolt push
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->

<!-- BEGIN BEADS CODEX SETUP: generated by bd setup codex -->
## Beads Issue Tracker

Use Beads (`bd`) for durable task tracking in repositories that include it. Use the `beads` skill at `.agents/skills/beads/SKILL.md` (project install) or `~/.agents/skills/beads/SKILL.md` (global install) for Beads workflow guidance, then use the `bd` CLI for issue operations.

### Quick Reference

```bash
bd ready                # Find available work
bd show <id>            # View issue details
bd update <id> --claim  # Claim work
bd close <id>           # Complete work
bd prime                # Refresh Beads context
```

### Rules

- Use `bd` for all task tracking; do not create markdown TODO lists.
- Run `bd prime` when Beads context is missing or stale. Codex 0.129.0+ can load Beads context automatically through native hooks; use `/hooks` to inspect or toggle them.
- Keep persistent project memory in Beads via `bd remember`; do not create ad hoc memory files.

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/core-concepts/sync-concepts.md for details and anti-patterns.
<!-- END BEADS CODEX SETUP -->

## Kanban workspace
See [context/kanban-workspace.md](context/kanban-workspace.md) for the UI, filters, quick-create flow and validation.
