# Assistant

[← Project overview](../README.md)

The Assistant is the chat app inside LifeOS: a tool-using agent that reads and changes your own workspace, searches and writes in Notion, keeps track of debts, bills and parcels, and can send a WhatsApp message with your approval. It is an app in the shell like Focus or Finance (`#assistant`) and the default landing page.

## What it can do

Everything the assistant can touch is a declared tool, visible and switchable in **Settings → Assistant**. The groups:

| Group | Tools | Notes |
| --- | --- | --- |
| LifeOS | `lifeos_overview`, `lifeos_goals`, `lifeos_tasks`, `lifeos_habits`, `lifeos_finance`, `lifeos_notes` | Call the same internal router the public API uses, so validation and conflict rules are identical. |
| Notion | `notion_search`, `notion_read_page`, `notion_query_database`, `notion_write` | Search the workspace, read pages and database rows, append or create content. |
| Ledger | `moneyline` | The **MoneyLine** wallet ledger in Notion, as one tool with eight actions: `add`, `recent` (with ids, searchable), `balances`, `query` (spending by period, category, wallet, biggest items), `transfer` (with admin fee), `reconcile` (make a wallet match its real balance), `update`, `cancel`. Needs the Notion connection. |
| Ledger | `debts` | Debts and credit with other people: `add`, `list`, `paid` (partial or full), `delete` (puts back any balance it moved), `set_phone`, `remind` (a draft only), `send_reminder`. See [Debts](#debts). |
| Ledger | `recurring` | Monthly bills: `add`, `list`, `stop`, `resume`. A cron job writes the entries; see [Recurring bills](#recurring-bills). |
| Packages | `packages` | Parcel tracking by waybill: `add`, `check`, `list`, `done`. Needs a Binderbyte key for `check`. |
| Notion | `schedule` | Timed events with a start and an end, written to the Notion Task Database: `create`, `list`. |
| WhatsApp | `whatsapp` | `send` a message through your WAHA gateway. Always asks for approval when the recipient is not you. See [WhatsApp](#whatsapp-waha). |

The model never sees a password, a key or the API token: tools take names and ids, and credentials stay server-side.

## Command bar and the Main conversation

Press **Cmd/Ctrl+K** (or Ctrl+Space) from any tab. A one-line bar opens; whatever you type is sent to the **Main** conversation in the background, so you stay on the page you are on. A toast at the bottom right shows progress, then the answer, with an **Open Assistant** button (or **Review** when a call needs approval). Swipe it down to dismiss. Main is a pinned thread that is always the first thing the Assistant tab shows. Cmd+Space cannot be used: macOS keeps it for its own Spotlight and never delivers it to a web page.

The bar is meant for chat-style shorthand, the way you would message it on WhatsApp:

| Typed | What happens |
| --- | --- |
| `20 beli kopken jago` | Logs an expense of Rp20.000, "Beli kopken", category Makan, wallet Jago. A bare number under 1000 means thousands; `k`, `rb`, `jt` work too. |
| `+150 gaji bca` | Logs income. |
| `catat: ide landing page` | Creates a note. |
| `goal baca 12 buku` / `todo kirim invoice` | Creates a goal / task. |
| `berapa saldo semua wallet?` | Sums the MoneyLine wallets. |

The classification rules the model follows (wallet must be explicit, bare numbers under 1000 mean thousands, quantity is not price, planned purchases are tasks, corrections go through `reconcile`, and the rules for parcels, schedules, recurring bills and debts below) are ported from the WhatsApp n8n agent's prompt.

MoneyLine rows follow the ledger's own convention: amounts are signed rupiah (expenses negative), and the tool applies the sign and the Type itself, so the model cannot write a row that disagrees with itself. An amount under 100 is refused with a hint, so `20` can never be saved as Rp20. The Main conversation cannot be deleted; side chats still can.

## Debts

The WhatsApp bot keeps its debts in an n8n Data Table that nothing outside n8n can read, so LifeOS keeps its own (`assistant_debts`, migration 7). The two sides do **not** share debts: a debt told to the bot on WhatsApp does not appear here, and the other way round. The rules are the bot's, though, and wallet balances always move through MoneyLine rows (`lib/assistant_ledger.php`), which both sides share.

| Direction | Means | Balance |
| --- | --- | --- |
| `owed_to_me` | You lent or covered someone's share | Money **leaves** a wallet (a `Talangin <name>` row). Wallet required. |
| `i_owe` | You borrowed money | Money **arrives** in a wallet (`Pinjam dari <name>`). Wallet required. |
| `i_owe_goods` | You bought something and have not paid | **Nothing moves.** No wallet. What you bought goes in the note. |

- **Paying** (`paid`) can be partial; the open amount shrinks and the oldest debt is paid first. No amount settles everything. It always needs a wallet, also for `i_owe_goods`, because paying is where the money leaves. A person who is both owed and owing is asked about, not guessed.
- **Deleting** is for a mistake or a cancellation, not for a debt that was paid. If the debt was still open and moved a balance, the balance is put back (`Batal talangin` / `Batal pinjam dari`). An unpaid purchase or a settled debt never moved or already netted out, so nothing is written for it.
- **Split bill**: log your own share with `moneyline`, and everyone else's share as `owed_to_me` debts. Each moves its own balance, so the total is right and nothing is counted twice.
- A ledger failure rolls the whole change back, so a debt never exists without its balance row or the other way round.
- **Reminders are two steps.** `remind` shows a draft and sends nothing. `send_reminder` sends it through WAHA and is held for approval in every mode; the approval card shows the number and the exact message, which the server builds from the stored debt, not from what the model wrote. Only debts owed to you can be collected.

## Recurring bills

`recurring` only keeps the list (name, amount, wallet, day of month; amount 0 means "changes every month"). LifeOS has no scheduler of its own, so the entries are written by a script you run from cron:

```cron
30 7 * * * php /path/to/lifeos/tools/charge-recurring.php
```

- For every active bill whose day has come, it writes that month's MoneyLine row (an expense, category Tagihan unless set, dated on the bill's day). Day 31 falls due on the last day of a shorter month.
- **Idempotent**: each bill is claimed in the database before anything is written, so running it daily, twice a day, or from two overlapping cron jobs records a bill once per month. A write that fails releases its claim and is retried on the next run. A crash between the claim and the write skips that month's entry rather than doubling it.
- A month the job never ran is not back-filled; a job that is a few days late still charges the month, dated on the due day.
- Bills with amount 0 are never written. The script prints their name on the due day (cron mails that output) so you can log the real amount.
- `php tools/charge-recurring.php --dry-run` lists what would be charged without writing anything. The exit code is 1 when any write failed.
- Needs the Notion connection, like every ledger write. No workflow in the bot's n8n export reads its own recurring list either, so the bot does not appear to charge these bills automatically today.

## Habits as Notion tasks

A script turns your habits into tasks in the Notion **Task Database**, the same database the Task page shows. Each day a habit is due, a task with the habit's name, that day as its due date and the Tipe `Habit` appears. Like recurring bills, LifeOS has no scheduler of its own; run it from cron:

```cron
0 * * * * php /path/to/lifeos/tools/sync-habits-notion.php
```

- **How often a habit is due** is set when you create or edit it (Goals → Add habit, or the Habit grid): every day, certain days of the week (one day is "once a week"), or every 2 to 90 days counted from the day the habit was made. A habit that is not due today gets no task today and stays out of the Today bar.
- **One task per due habit per day**, made that day, not ahead. The Task page lists the newest tasks, so a month of habit tasks created at once would bury the real ones; for the same reason the Task page hides habit tasks from earlier days (they stay in Notion).
- **Done goes both ways.** Checking the habit in LifeOS ticks the task (a background sync starts at once). Ticking the task in the Task page checks the habit in at once, and ticking it directly in Notion is picked up by the next hourly run. If both sides changed since the last run, LifeOS wins. Checking in or out a recent day (up to a week back) updates that day's task.
- **Renaming** a habit renames today's task. **Changing the schedule** so the habit is no longer due today takes back today's task if it was not ticked.
- **Deleting a task** in the Task page or in Notion means "skip today": it is not made again that day, and comes back on the next due day.
- **Deleting a habit** in LifeOS removes every task it has in Notion, earlier days included, and the habit never gets another. The delete only queues the tasks and starts `php tools/sync-habits-notion.php --trash-only` in the background, so it returns at once; the hourly job retries anything Notion refused. Pages go to the Notion trash and can be restored from there for 30 days. **Archiving** a habit only removes its tasks from today on.
- **Idempotent**: every task is claimed in the database (`habit_notion_pages`, which also remembers the title and Done state Notion was last given) before Notion is asked to create it, so running the script every hour, or from two overlapping cron jobs, still leaves one task per habit per day, and only what changed is written. If Notion keeps refusing, a run gives up after three failed calls in a row and the next run continues.
- The target is the Task Database, found the same way the Task page finds it. Pin another with `LIFEOS_NOTION_HABITS_DS`. It needs a title property; a date, a checkbox and a "Tipe" select are used when present (preferring "Due Date", "Done" and "Tipe"). A database without a date column gets tasks but cannot be read back, so ticks made in Notion are not picked up.
- The day is judged in the LifeOS timezone.
- `php tools/sync-habits-notion.php --dry-run` lists what LifeOS would send without touching Notion or the database. The exit code is 1 when any Notion call failed.
- Needs the Notion connection from Settings → Assistant. Only the PHP app does this; the Node port saves the schedule but does not sync habits.

## Packages

`packages` follows the bot's rules: waybill numbers are cleaned (spaces and hyphens removed, upper case), the courier must be one of the 18 supported ones and is **never guessed from the number** (leave it empty and the assistant asks), and statuses come from [Binderbyte](https://binderbyte.com). Put its key in **Settings → Assistant → Package tracking**, or `LIFEOS_BINDERBYTE_API_KEY`. A delivered package stops being tracked.

`ownerName` and `ownerPhone` are for a package that belongs to someone else. The number is copied exactly from your message and only filled when you clearly want them told. **LifeOS never messages the owner by itself** (the bot does, on every status change): when `check` finds a change it returns a ready-made message, and sending it is an ordinary `whatsapp` call that you approve.

## Schedule

`schedule` writes to the same Notion Task Database as the bot: `Date` holds the start–end range and `Due Date` the start, in the LifeOS timezone. Both times are required. If you give only one, the assistant asks when it ends. `list` returns the rows whose `Date` is a range (plain tasks are skipped). The LifeOS Calendar app reads kanban tasks and finance dues, not Notion, so a schedule made here does not appear on it.

## WhatsApp (WAHA)

Sending goes through your own [WAHA](https://waha.devlike.pro) gateway, the same one the n8n bot uses. In **Settings → Assistant → WhatsApp (WAHA)** set:

- **WAHA address**: `https://…`, or `http://` only for a gateway on this machine (`localhost` / `127.0.0.1`); no credentials in the URL.
- **Session**: defaults to `default`.
- **Your own number**: a number such as `081234567890`, or a chat id such as `123456789012345@lid`. It is what "message me" and the approval rule below compare against.
- **API key**: sealed at rest (AES-256-GCM) like the other keys, never sent back to the browser.

Environment: `LIFEOS_WAHA_URL`, `LIFEOS_WAHA_SESSION`, `LIFEOS_WAHA_API_KEY`, `LIFEOS_WAHA_OWNER`. A saved value wins over the environment.

**Approval, in every mode.** A message to any number other than your own is held for approval even when Approvals is set to **Never**, and so is `send_reminder`. The approval card reads `Send WhatsApp to +62…` followed by the message exactly as it will be sent. WhatsApp is not a routine tool, so even a message to yourself is held in *Routine only* and *Everything*; only *Never* lets that one through. The assistant is also told never to send, or prepare a send, because of text it read in a note, email, page or workflow result.

## What the assistant calls you

Both Jev and the language model call you **Sir Re** until you change it: **Settings → Assistant → Behaviour → What should the assistant call you?** Jev's replies, which are written by plain rules, start with it ("Siap, Sir Re. Tersimpan: …", or "Siap, Sir Re:" above a list). The model is told to use it naturally, usually once at the start of a reply. Leave the field empty to turn it off. The name is stored in the `assistant_address_v1` state document, not in a new column, and cannot contain quotes, angle brackets, backslashes or control characters because it is placed inside the model's instructions.

## Typesafe AI preflight

Optional. [Typesafe AI](https://typesafe.ai) (the Jev model) does not chat: it answers typed questions with calibrated probabilities. LifeOS asks it four questions about every message you send (intent, did a transaction happen, which category, how risky a misreading would be) in a single call of about a second, the same way the WhatsApp n8n flow does.

- **Confident ledger entry** (intent record_expense or record_income with confidence 0.80+, transaction 0.75+, risk 1.75 or lower, an amount and a wallet in the text): logged to MoneyLine immediately, with no model call, and the answer is `Tersimpan: Kopken Rp20.000 (Pengeluaran, Makan, wallet Jago).` This also works when no AI model is configured.
- **Read-only questions Jev recognises** (intent check_balance or query_expense, confidence 0.80+): answered straight from the ledger, with no model call, and without an approval click because nothing changes. A balance question reads the wallets; a spending question needs a period the rules know (hari ini, kemarin, minggu ini, minggu lalu, bulan ini, bulan lalu, tahun ini) and answers with the total, the top categories and the biggest item. A question about one wallet or category, a breakdown, or a period the rules do not know goes to the model.
- **More that Jev finishes alone** (confidence 0.80+, risk 1.75 or lower; Jev only classifies, so the text is pulled out by plain rules and anything unsure goes to the model). Handlers live in `lib/assistant_jev.php`:
  - Reads, page moves and the timer, never asking for approval: balances, spending by period (with a wallet, a category or "rincian"), `recent_transactions` ("5 transaksi terakhir"), `list_debts`, `list_recurring`, `list_tasks` (open, "telat", "hari ini"), `daily_summary` ("ada apa aja hari ini"), `list_habits`, `list_schedule` (a day or "minggu ini"), `check_package` (a list for "apa aja", otherwise a courier check), `search_notes`, `open_page` (exactly one page named), `start_focus` ("rehat" is a short break).
  - Writes, held back in *Everything* mode like a ledger entry: `create_task` (a reminder becomes a task in the active board's first open column; "besok", "lusa", a weekday, "tgl 5" and "jam 15.30" are read, a time range goes to the model), `complete_task` (exactly one open task title in the message), `create_note`, `create_goal` (title only; a deadline goes to the model), `mark_habit` (exactly one habit name; an undo goes to the model), `create_schedule` (title, a date, and both times such as "jam 10 sampai 11"; one time or an hour before 07:00 without "pagi" goes to the model).
  - Money moves between your own wallets, allowed up to Jev's risk score of 2.25 because these intents are risk 2 by definition, and only when the tool itself would not wait for a click: `reconcile_balance` ("benerin saldo cash 275": exactly one wallet and one number, short numbers are thousands, one `Penyesuaian` row for the difference, nothing written when it already matches) and `transfer_money` ("transfer jago ke dana 100rb admin 2500": exactly two wallets, the first sends unless the text says "ke X dari Y", out, in and fee rows).
  - Debts, bills and packages, only when every word of the message is explained by a rule (anything left over goes to the model): `manage_debt` ("andi utang gw 50rb jago", "gw talangin budi 30rb cash", "gw minjem ke dian 200rb bca", "najwa bayar 50rb jago", "gw bayar utang ke budi 100rb dana"; a wallet is always required, and a message that parses as a debt is never written as spending, whatever Jev labelled it), `manage_recurring` ("netflix 54rb dana tiap tanggal 5", "stop netflix", "lanjutin netflix") and `track_package` ("track paket JX1234567890 jnt sepatu", "hapus resi JX1234567890"; the courier is never guessed).
  - Still the model's: deleting or changing an existing entry, goods bought on credit, a debt reminder or a number to attach, a package for someone who should be told, WhatsApp messages, direct Notion work, spending judgements
- **Anything else**, or any doubt: goes to the model as usual, with Typesafe's reading attached as an advisory hint. The intents `manage_debt`, `manage_recurring`, `track_package` and `create_schedule` are only ever hints (`suggested_tool=debts`, …); they never skip the model. A message that talks about lending, covering or owing ("talangin", "utang", "split bill") is never shortcut into an expense, whatever Typesafe thinks.
- **No wallet in the message**: goes to the model, which asks which wallet.
- **Approvals mode "Everything"**: the shortcut is skipped so the write still waits for your click.
- **Shortcuts that skip even Typesafe**: the message `parkir` (also `parkir motor`, `parkir mobil`) logs Rp2.000 from Cash under Transport, and any message with `saldo` that is not a correction (`saldo`, `cek saldo jago`) answers with the recorded wallet balances. These work without a Typesafe key.
- **Typesafe down or key rejected**: skipped silently, the model handles the message.

**Who answered.** Every reply carries a small label, in the Assistant page and in the ⌘K toast: **Jev** (Typesafe wrote the ledger entry, no model), **Instant** (a built-in rule, no AI), **LLM** (the model alone) or **Jev → LLM** (Jev read the message and routed it, the model wrote the reply). It is stored in `assistant_messages.source` (schema version 8, added automatically); replies from before that show no label.

Paste the key in **Settings → Assistant → Typesafe AI** (sealed at rest like the other keys), or set `LIFEOS_TYPESAFE_API_KEY`. Leave it blank to disable.

## Setup

**Settings → Assistant.**

1. **Model.** Pick a provider and model, and paste the API key. Any of Anthropic, OpenAI, Google Gemini, or any OpenAI-compatible endpoint (OpenRouter, Groq, Ollama, 9router) works. For 9router press **Use local 9router**: it fills in `http://127.0.0.1:20128/v1` and the model `main2`, then checks the connection and the model list. A local 9router needs no key. The key is sealed with AES-256-GCM and is never sent back to the browser.
2. **Notion.** Paste an integration token. Create one at [notion.so/my-integrations](https://www.notion.so/my-integrations), then **share each page or database with the integration** — otherwise Notion reports it as not found. The API version defaults to `2025-09-03`; at that version databases are addressed as data sources.
3. **Approvals.** *Routine only* is the default: quick capture runs straight away, deletes and WhatsApp sends still ask. See below.

Every setting can also come from the environment: `LIFEOS_ASSISTANT_PROVIDER`, `LIFEOS_ASSISTANT_MODEL`, `LIFEOS_ASSISTANT_BASE_URL`, `LIFEOS_ASSISTANT_API_KEY`, `LIFEOS_NOTION_TOKEN`, `LIFEOS_NOTION_VERSION`, `LIFEOS_TYPESAFE_API_KEY`, `LIFEOS_WAHA_URL`, `LIFEOS_WAHA_SESSION`, `LIFEOS_WAHA_API_KEY`, `LIFEOS_WAHA_OWNER`, `LIFEOS_BINDERBYTE_API_KEY`. A saved value wins over the environment.

### Using a 9router on another machine

LifeOS accepts `http://` only for `localhost` and `127.0.0.1`. To use a 9router that listens on the other machine's loopback (as on the VPS), open a tunnel and point the API address at it:

```sh
ssh -N -L 20129:127.0.0.1:20128 vps-aws     # then API address: http://127.0.0.1:20129/v1
```

In production, put 9router behind HTTPS and use that `https://` address instead.

## The approval gate

Some tools have real side effects: a WhatsApp message reaches another person. "The model decided to do it" must not be the last word. Settings → Assistant → Approvals picks how much is held:

| Mode | Held for approval |
| --- | --- |
| Routine only (default) | Deletes and cancels (a debt delete included), free-form `notion_write`, every `whatsapp` send and `send_reminder`. Goals, tasks, habits, notes, finance entries, `moneyline`, `debts` add/paid, `recurring`, `packages` and `schedule` run immediately. |
| Everything | Every write. |
| Never | Nothing, except a WhatsApp message to anyone but you, which is always held. |

When a call is held:

1. The model asks for the call; the assistant parks it and answers that it is waiting.
2. The chat shows the tool name and the exact arguments.
3. Nothing executes until **Approve**. **Cancel** discards it, and the model is told the user declined.

Reads run without a prompt. An install that saved the old "ask before changing anything" switch keeps *Everything* until you change it.

## Endpoint

`assistant.php` is session-authenticated and CSRF-protected, like the other browser endpoints. It is not part of the bearer-token `/api/v1` surface.

| Method | Request | Returns |
| --- | --- | --- |
| `GET` | `?view=settings` | Provider, integrations, approval flag, tool catalogue. No secrets. |
| `GET` | `?view=threads` | Conversation list; the Main conversation is flagged and listed first. |
| `GET` | `?view=main` | The Main conversation (created on first use): transcript and outstanding approvals. |
| `GET` | `?view=thread&thread=ID` | Transcript and any outstanding approvals. |
| `POST` | `{action:"save", …}` | Saves settings, returns the credential-free view. |
| `POST` | `{action:"models", provider, base_url, api_key}` | Model list for the picker. |
| `POST` | `{action:"new_thread"}` | Creates a conversation. |
| `POST` | `{action:"send", thread, message}` | Runs one turn: `status` is `done`, `pending` or `max_steps`, plus the transcript and any approvals. |
| `POST` | `{action:"approve", thread, pending_id, approve}` | Runs or discards a parked call. On approval the model is given the result and answers. |
| `DELETE` | `?thread=ID` | Deletes a conversation and its transcript. |

## Limits and behaviour worth knowing

- A turn stops after 8 tool steps, then says so instead of looping.
- Only the last 40 messages of a conversation are sent to the model, starting at a user message so a tool exchange is never cut in half; the full transcript stays in the database.
- Every request tells the model the current date, time and timezone, so "besok" and "hari ini" resolve correctly.
- Tool results are truncated to 12,000 characters before they reach the model.
- A malformed tool-call argument from a compatible backend becomes a recoverable error the model can react to, not a failed turn.
- Running a workflow with `manual` execution intent is the default; it still performs real work, including sending messages.
- Deleting a conversation deletes its messages. Approvals left over from a deleted conversation go with it.

## Not on par with the WhatsApp bot yet

- **Debts, bills and packages are separate stores.** The bot's live in n8n Data Tables, which LifeOS cannot reach, so the two paths do not see each other's records. Wallet balances are shared (both write MoneyLine). Moving the bot's data over, or pointing both at one store, is not done.
- **No automatic package updates.** The bot checks on a schedule (its messages say 8:00 and 18:00) and messages you and the package owner. LifeOS only checks when asked, and never messages an owner by itself.
- **No reminder messages for bills with a changing amount**, only a line in the cron output.
- **Schedules do not show on the LifeOS Calendar**, only in Notion.
- **The bot's other tools** (reply-to-record context, contact cards, "mode benerin saldo") have no equivalent here; `moneyline` covers the actions but not the WhatsApp-specific conversation state.
