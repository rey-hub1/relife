<?php

declare(strict_types=1);

require_once __DIR__ . '/assistant_jev_catalog.php';

/**
 * What Jev (Typesafe AI) can finish without a language model.
 *
 * Jev only classifies, so each handler here pulls what it needs out of the message with
 * plain rules and answers from the tool's own output. Whenever a rule is not sure, the
 * handler returns null and the message goes to the model with Jev's reading as a hint.
 * Reads never wait for approval; writes follow the same rule as a ledger entry.
 */

/** Words that only phrase the command: "tolong catatin ke notes", "bikin goal baru". */
const JEV_COMMAND_WORDS = ['tolong', 'tambah', 'tambahin', 'buat', 'buatin', 'bikin', 'bikinin', 'catat', 'catatin', 'tulis', 'tulisin', 'simpan', 'simpen', 'simpenin', 'masukin', 'ke', 'note', 'notes', 'catatan', 'memo', 'goal', 'goals', 'target', 'baru', 'ini', 'dong', 'ya'];

/** The same for a task or reminder: "tolong ingetin gue bayar listrik". */
const JEV_TASK_WORDS = ['tolong', 'tambah', 'tambahin', 'buat', 'buatin', 'bikin', 'bikinin', 'catat', 'catatin', 'task', 'tasks', 'tugas', 'todo', 'to-do', 'reminder', 'ingetin', 'ingatkan', 'ingatin', 'jangan', 'lupa', 'ke', 'gw', 'gue', 'aku', 'saya', 'dong', 'ya', 'baru', 'ini', 'untuk', 'nanti'];

const JEV_WEEKDAYS = ['senin' => 1, 'selasa' => 2, 'rabu' => 3, 'kamis' => 4, 'jumat' => 5, "jum'at" => 5, 'sabtu' => 6];

/** Spoken names for the app's pages. */
const JEV_PAGE_WORDS = [
    'dashboard' => ['dashboard', 'beranda', 'home', 'overview'],
    'focus' => ['focus', 'fokus', 'pomodoro', 'timer'],
    'finance' => ['finance', 'keuangan'],
    'habittify' => ['habit', 'habits', 'habittify', 'kebiasaan'],
    'task' => ['task', 'tasks', 'tugas', 'todo', 'to-do'],
    'kanban' => ['kanban', 'board', 'papan'],
    'calendar' => ['calendar', 'kalender', 'jadwal'],
    'goals' => ['goal', 'goals', 'target'],
    'notes' => ['notes', 'note', 'catatan'],
    'notepad' => ['notepad'],
    'settings' => ['settings', 'setting', 'pengaturan'],
    'assistant' => ['assistant', 'asisten'],
];

/** Drops the leading command words, leaving what the user actually wants saved. */
function jev_strip_command(string $message, array $commandWords = JEV_COMMAND_WORDS): string
{
    $words = preg_split('/\s+/u', trim($message), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    $dropped = 0;
    while ($words !== [] && $dropped < 8 && in_array(mb_strtolower(rtrim($words[0], ':,-')), $commandWords, true)) {
        array_shift($words);
        $dropped++;
    }
    return trim(implode(' ', $words), " \t\n\r:-");
}

function jev_tool(PDO $db, array $config, string $tool, array $input): mixed
{
    $result = assistant_run_tool($tool, $input, $db, $config);
    if (!$result['ok']) return null;
    $decoded = json_decode($result['result'], true);
    return json_last_error() === JSON_ERROR_NONE ? $decoded : $result['result'];
}

/** "Rp50.000" lists: who owes the user and whom the user owes, open amounts only. */
function jev_debts_reply(PDO $db, array $config): ?array
{
    $data = jev_tool($db, $config, 'debts', ['action' => 'list']);
    if (!is_array($data) || !isset($data['owed_to_me'], $data['i_owe'])) return null;
    $line = function (array $row): string {
        $text = '- ' . $row['person'] . ': ' . preflight_rupiah((int) $row['amount']);
        if ((string) $row['note'] !== '') $text .= ' (' . $row['note'] . ')';
        if ((string) $row['due_date'] !== '') $text .= ', jatuh tempo ' . $row['due_date'];
        return $text;
    };
    $owed = array_values(array_filter($data['owed_to_me'], fn ($row) => $row['status'] === 'open'));
    $owe = array_values(array_filter($data['i_owe'], fn ($row) => $row['status'] === 'open'));
    if ($owed === [] && $owe === []) return ['reply' => 'Tidak ada utang atau piutang yang masih terbuka.', 'tool' => 'debts'];
    $lines = [];
    if ($owed !== []) { $lines[] = 'Mereka utang ke kamu (' . preflight_rupiah((int) $data['owed_to_me_total']) . '):'; foreach ($owed as $row) $lines[] = $line($row); }
    if ($owe !== []) { if ($lines !== []) $lines[] = ''; $lines[] = 'Kamu utang ke mereka (' . preflight_rupiah((int) $data['i_owe_total']) . '):'; foreach ($owe as $row) $lines[] = $line($row); }
    return ['reply' => implode("\n", $lines), 'tool' => 'debts'];
}

function jev_recurring_reply(PDO $db, array $config): ?array
{
    $data = jev_tool($db, $config, 'recurring', ['action' => 'list']);
    if (!is_array($data) || !isset($data['active'])) return null;
    if ($data['active'] === [] && ($data['paused'] ?? []) === []) return ['reply' => 'Belum ada langganan atau tagihan rutin yang tercatat.', 'tool' => 'recurring'];
    $line = fn (array $row) => '- ' . $row['name'] . ': ' . ((int) $row['amount'] > 0 ? preflight_rupiah((int) $row['amount']) : 'nominal berubah tiap bulan') . ', tiap tanggal ' . $row['day_of_month'] . ' (' . $row['wallet'] . ')';
    $lines = [];
    if ($data['active'] !== []) { $lines[] = 'Langganan aktif, total ' . preflight_rupiah((int) $data['monthly_total']) . ' per bulan:'; foreach ($data['active'] as $row) $lines[] = $line($row); }
    if (($data['paused'] ?? []) !== []) { if ($lines !== []) $lines[] = ''; $lines[] = 'Dijeda:'; foreach ($data['paused'] as $row) $lines[] = $line($row); }
    return ['reply' => implode("\n", $lines), 'tool' => 'recurring'];
}

/** The text a note search is about: "cari note tentang kopi" -> "kopi". */
function jev_note_query(string $message): string
{
    if (preg_match('/\b(?:tentang|soal|mengenai|bahas|about)\s+(.+)$/iu', $message, $match)) return trim($match[1], " \t\n\r?!.\"'");
    $words = preg_split('/\s+/u', trim($message, " \t\n\r?!."), -1, PREG_SPLIT_NO_EMPTY) ?: [];
    $skip = ['cari', 'carikan', 'carikan', 'cariin', 'search', 'find', 'note', 'notes', 'catatan', 'memo', 'di', 'yang', 'ada', 'gw', 'gue', 'aku', 'saya', 'punya', 'dong', 'ya', 'tolong', 'mana'];
    return trim(implode(' ', array_filter($words, fn ($word) => !in_array(mb_strtolower($word), $skip, true))));
}

function jev_notes_reply(PDO $db, array $config, string $message): ?array
{
    $query = jev_note_query($message);
    if (mb_strlen($query) < 2) return null;
    $data = jev_tool($db, $config, 'lifeos_notes', ['action' => 'search', 'query' => $query]);
    if (is_string($data)) return ['reply' => 'Tidak ada note yang menyebut "' . $query . '".', 'tool' => 'lifeos_notes'];
    if (!is_array($data) || $data === []) return null;
    $lines = ['Ketemu ' . count($data) . ' note tentang "' . $query . '":'];
    foreach (array_slice($data, 0, 8) as $note) {
        $title = trim((string) ($note['title'] ?? '')) !== '' ? trim((string) $note['title']) : 'Tanpa judul';
        $snippet = trim(preg_replace('/\s+/u', ' ', (string) ($note['body'] ?? '')) ?? '');
        $lines[] = '- ' . $title . ($snippet !== '' ? ': ' . mb_strimwidth($snippet, 0, 90, '…') : '');
    }
    return ['reply' => implode("\n", $lines), 'tool' => 'lifeos_notes'];
}

/** Only handle simple whole-list questions; leave filters and analysis to the model. */
function jev_plain_list_request(string $message, string $subject): bool
{
    $words = $subject === 'goals' ? 'goal|goals|target|progres|progress|kemajuan|aktif|diarsipkan|arsip' : 'note|notes|catatan';
    $text = mb_strtolower(trim($message));
    $text = preg_replace('/\b(?:' . $words . '|gue|gw|aku|saya|ku|apa|aja|saja|yang|semua|daftar|lihat|tampilkan|tolong|dong|ya|gimana|bagaimana|berapa|ada|di)\b/u', ' ', $text) ?? $text;
    return trim($text, " \t\n\r?!.,:") === '';
}

function jev_goals_reply(PDO $db, array $config, string $message): ?array
{
    if (!jev_plain_list_request($message, 'goals')) return null;
    $goals = jev_tool($db, $config, 'lifeos_goals', ['action' => 'list']);
    if (!is_array($goals) || !array_is_list($goals)) return null;
    $archived = preg_match('/\b(?:arsip|diarsipkan)\b/iu', $message) === 1;
    $goals = array_values(array_filter($goals, fn ($goal) => is_array($goal) && (($goal['effectiveStatus'] ?? $goal['status'] ?? 'active') === 'archived') === $archived));
    $label = $archived ? 'Goal yang diarsipkan' : 'Goal';
    if ($goals === []) return ['reply' => $label . ' belum ada.', 'tool' => 'lifeos_goals'];
    $lines = [$label . ' (' . count($goals) . '):'];
    foreach (array_slice($goals, 0, 10) as $goal) {
        $line = '- ' . (trim((string) ($goal['title'] ?? '')) ?: 'Tanpa judul');
        if (isset($goal['progress']['percent']) && is_numeric($goal['progress']['percent'])) $line .= ' — ' . $goal['progress']['percent'] . '%';
        if (!empty($goal['deadline'])) $line .= ', tenggat ' . $goal['deadline'];
        if (($goal['effectiveStatus'] ?? '') === 'completed') $line .= ' (selesai)';
        $lines[] = $line;
    }
    if (count($goals) > 10) $lines[] = 'Menampilkan 10 dari ' . count($goals) . ' goal.';
    return ['reply' => implode("\n", $lines), 'tool' => 'lifeos_goals'];
}

function jev_list_notes_reply(PDO $db, array $config, string $message): ?array
{
    if (!jev_plain_list_request($message, 'notes')) return null;
    $notes = jev_tool($db, $config, 'lifeos_notes', ['action' => 'list']);
    if (!is_array($notes) || !array_is_list($notes)) return null;
    if ($notes === []) return ['reply' => 'Belum ada catatan yang bisa ditampilkan.', 'tool' => 'lifeos_notes'];
    $lines = ['Catatan (' . count($notes) . '):'];
    foreach (array_slice($notes, 0, 10) as $note) {
        if (!is_array($note)) return null;
        $title = trim((string) ($note['title'] ?? '')) ?: 'Tanpa judul';
        $body = trim(preg_replace('/\s+/u', ' ', (string) ($note['body'] ?? '')) ?? '');
        $lines[] = '- ' . $title . ($body !== '' ? ': ' . mb_strimwidth($body, 0, 90, '…') : '');
    }
    if (count($notes) > 10) $lines[] = 'Menampilkan 10 dari ' . count($notes) . ' catatan.';
    return ['reply' => implode("\n", $lines), 'tool' => 'lifeos_notes'];
}

/** The one page the message names, or null when it names none or several. */
function jev_page(string $message): ?string
{
    $text = mb_strtolower($message);
    $found = [];
    foreach (JEV_PAGE_WORDS as $page => $words) {
        foreach ($words as $word) if (preg_match('/(?<![\p{L}\p{N}])' . preg_quote($word, '/') . '(?![\p{L}\p{N}])/u', $text) === 1) { $found[$page] = true; break; }
    }
    return count($found) === 1 ? array_key_first($found) : null;
}

function jev_open_reply(PDO $db, array $config, string $message): ?array
{
    $page = jev_page($message);
    if ($page === null) return null;
    $data = jev_tool($db, $config, 'lifeos_app', ['action' => 'open', 'page' => $page]);
    return $data === null ? null : ['reply' => 'Membuka halaman ' . $page . '.', 'tool' => 'lifeos_app'];
}

function jev_focus_reply(PDO $db, array $config, string $message): ?array
{
    $text = mb_strtolower($message);
    $mode = match (true) {
        (bool) preg_match('/istirahat\s+panjang|long\s+break/u', $text) => 'long',
        (bool) preg_match('/istirahat|break|rehat/u', $text) => 'short',
        default => 'focus',
    };
    if (jev_tool($db, $config, 'lifeos_app', ['action' => 'focus', 'mode' => $mode, 'start' => true]) === null) return null;
    return ['reply' => ['focus' => 'Membuka Focus dan memulai pomodoro 25 menit.', 'short' => 'Membuka Focus dan memulai istirahat pendek 5 menit.', 'long' => 'Membuka Focus dan memulai istirahat panjang 15 menit.'][$mode], 'tool' => 'lifeos_app'];
}

function jev_note_write(PDO $db, array $config, string $message): ?array
{
    $body = jev_strip_command($message);
    if (mb_strlen($body) < 3) return null;
    $title = mb_strimwidth(preg_split('/\R|(?<=[.!?])\s/u', $body, 2)[0] ?: $body, 0, 60, '…');
    $saved = jev_tool($db, $config, 'lifeos_notes', ['action' => 'create', 'title' => $title, 'body' => $body]);
    return $saved === null ? null : ['reply' => 'Tersimpan di Notes: "' . $title . '".', 'tool' => 'lifeos_notes'];
}

function jev_goal_write(PDO $db, array $config, string $message): ?array
{
    // A deadline or a how-to-measure clause is what makes a goal SMART; the model asks for it.
    if (preg_match('/\b(?:deadline|tenggat|sampai|sampe|hingga|tgl|tanggal|bulan|tahun|taun|minggu|besok)\b|\d{4}-\d{2}-\d{2}/iu', $message) === 1) return null;
    $title = jev_strip_command($message);
    if (mb_strlen($title) < 3) return null;
    $title = mb_strtoupper(mb_substr($title, 0, 1)) . mb_substr($title, 1);
    $saved = jev_tool($db, $config, 'lifeos_goals', ['action' => 'create', 'title' => $title]);
    return $saved === null ? null : ['reply' => 'Goal dibuat: "' . $title . '".', 'tool' => 'lifeos_goals'];
}

/** Ticks the one habit whose name the message contains. */
function jev_habit_write(PDO $db, array $config, string $message): ?array
{
    $text = mb_strtolower($message);
    if (preg_match('/\b(?:batal|belum|undo|cancel|gajadi|nggak|ga|gak|tidak)\b/u', $text) === 1) return null;
    $habits = jev_tool($db, $config, 'lifeos_habits', ['action' => 'list']);
    if (is_array($habits) && isset($habits['habits']) && is_array($habits['habits'])) $habits = $habits['habits'];
    if (!is_array($habits)) return null;
    $matches = array_values(array_filter($habits, fn ($habit) => is_array($habit) && isset($habit['id'], $habit['name']) && mb_strlen((string) $habit['name']) >= 3 && str_contains($text, mb_strtolower((string) $habit['name']))));
    if (count($matches) !== 1) return null;
    $done = jev_tool($db, $config, 'lifeos_habits', ['action' => 'complete', 'id' => (string) $matches[0]['id']]);
    return $done === null ? null : ['reply' => 'Habit "' . $matches[0]['name'] . '" ditandai selesai hari ini.', 'tool' => 'lifeos_habits'];
}

/** Undo only an explicit request naming exactly one habit for today. */
function jev_habit_undo(PDO $db, array $config, string $message): ?array
{
    $text = mb_strtolower($message);
    if (!preg_match('/\b(?:batal(?:kan|in)?|hapus|undo|uncheck)\b/u', $text)) return null;
    if (preg_match('/\b(?:kemarin|besok|lusa|minggu|bulan|tanggal|tgl|tahun)\b|\d{4}-\d{2}-\d{2}/u', $text)) return null;
    $habits = jev_tool($db, $config, 'lifeos_habits', ['action' => 'list']);
    if (is_array($habits) && isset($habits['habits']) && is_array($habits['habits'])) $habits = $habits['habits'];
    if (!is_array($habits)) return null;
    $matches = array_values(array_filter($habits, fn ($habit) => is_array($habit) && isset($habit['id'], $habit['name']) && mb_strlen((string) $habit['name']) >= 3 && str_contains($text, mb_strtolower((string) $habit['name']))));
    if (count($matches) !== 1) return null;
    $rest = str_ireplace((string) $matches[0]['name'], ' ', $text);
    $rest = preg_replace('/\b(?:tolong|batal(?:kan|in)?|hapus|undo|uncheck|centang|centangnya|habit|kebiasaan|hari|ini|yang|gue|gw|aku|saya|dong|ya)\b/iu', ' ', $rest) ?? $rest;
    if (trim($rest, " \t\n\r?!.,:") !== '') return null;
    $input = ['action' => 'uncomplete', 'id' => (string) $matches[0]['id']];
    if (assistant_call_needs_approval($config, 'lifeos_habits', $input)) return null;
    return jev_tool($db, $config, 'lifeos_habits', $input) === null ? null : ['reply' => 'Centang habit "' . $matches[0]['name'] . '" untuk hari ini dibatalkan.', 'tool' => 'lifeos_habits'];
}

/**
 * Answers or performs the message when Jev's intent is one it can finish alone.
 *
 * @param array<string,mixed> $read from assistant_preflight_read
 * @return array{status:string, reply:string, steps:list<array>, pending:list}|null
 */
function jev_direct_turn(PDO $db, int $threadId, array $config, string $message, array $read): ?array
{
    $intent = (string) $read['intent'];
    $kind = JEV_CATALOG[$intent]['kind'] ?? null;
    // Ledger entries are written by assistant_preflight_direct, which knows the amount and the wallet.
    if ($kind === null || in_array($intent, ['record_expense', 'record_income'], true)) return null;
    $ceiling = $kind === 'money' ? JEV_MONEY_MAX_RISK : PREFLIGHT_MAX_RISK;
    if ($read['confidence'] < PREFLIGHT_MIN_INTENT_CONFIDENCE || ($read['risk'] ?? 99.0) > $ceiling) return null;
    // "Ask before everything" means even a note waits for a click, which the assistant's own loop parks.
    if ($kind !== 'read' && ($config['approval_mode'] ?? ASSISTANT_APPROVAL_ALL) === ASSISTANT_APPROVAL_ALL && !empty($config['confirm_mutations'])) return null;

    $answer = match ($intent) {
        'check_balance' => ($reply = preflight_balance_reply($db, $config, $message)) === null ? null : ['reply' => $reply, 'tool' => 'moneyline'],
        'query_expense' => ($reply = preflight_spending_reply($db, $config, $message)) === null ? null : ['reply' => $reply, 'tool' => 'moneyline'],
        'list_debts' => jev_debts_reply($db, $config),
        'list_recurring' => jev_recurring_reply($db, $config),
        'search_notes' => jev_notes_reply($db, $config, $message),
        'open_page' => jev_open_reply($db, $config, $message),
        'start_focus' => jev_focus_reply($db, $config, $message),
        'create_note' => jev_note_write($db, $config, $message),
        'create_goal' => jev_goal_write($db, $config, $message),
        'mark_habit' => jev_habit_write($db, $config, $message),
        'undo_habit' => jev_habit_undo($db, $config, $message),
        'list_tasks' => jev_tasks_reply($db, $config, $message),
        'daily_summary' => jev_summary_reply($db, $config),
        'list_habits' => jev_habits_reply($db, $config),
        'list_goals' => jev_goals_reply($db, $config, $message),
        'list_notes' => jev_list_notes_reply($db, $config, $message),
        'list_schedule' => jev_schedule_reply($db, $config, $message),
        'check_package' => jev_packages_reply($db, $config, $message),
        'recent_transactions' => jev_recent_reply($db, $config, $message),
        'create_task' => jev_task_write($db, $config, $message),
        'complete_task' => jev_task_done($db, $config, $message),
        'create_schedule' => jev_schedule_write($db, $config, $message),
        'reconcile_balance' => jev_reconcile_write($db, $config, $message),
        'transfer_money' => jev_transfer_write($db, $config, $message),
        'manage_debt' => jev_debt_write($db, $config, $message),
        'manage_recurring' => jev_recurring_write($db, $config, $message),
        'track_package' => jev_package_write($db, $config, $message),
    };
    if ($answer === null) return null;
    $turn = preflight_finish($db, $threadId, $answer['reply'], $answer['tool'], 'jev');
    $turn['steps'][0]['via'] = 'typesafe';
    return $turn;
}


// ---------------------------------------------------------------- dates and times

/**
 * The first date a message names, and the message without those words.
 * Understands ISO dates, hari ini, besok, lusa, a weekday, and "tgl 5".
 *
 * @return array{0:?string,1:string}
 */
function jev_take_date(string $text): array
{
    $today = new DateTimeImmutable(api_today());
    $take = function (string $pattern, callable $resolve) use (&$text) {
        if (preg_match($pattern, $text, $match) !== 1) return null;
        $text = trim(preg_replace('/\s+/u', ' ', str_replace($match[0], ' ', $text)) ?? $text);
        return $resolve($match);
    };
    $found = $take('/\b(\d{4}-\d{2}-\d{2})\b/u', fn ($m) => $m[1])
        ?? $take('/\b(?:hari ini|hr ini|today)\b/iu', fn () => $today->format('Y-m-d'))
        ?? $take('/\b(?:besok|bsk|tomorrow)\b/iu', fn () => $today->modify('+1 day')->format('Y-m-d'))
        ?? $take('/\blusa\b/iu', fn () => $today->modify('+2 days')->format('Y-m-d'));
    if ($found === null) {
        $day = $take("/\\b(?:hari\\s+)?(senin|selasa|rabu|kamis|jumat|jum'at|sabtu)\\b/iu", fn ($m) => JEV_WEEKDAYS[mb_strtolower($m[1])]);
        if ($day === null) $day = $take('/\bhari\s+minggu\b/iu', fn () => 7);
        if ($day !== null) {
            $ahead = ($day - (int) $today->format('N') + 7) % 7;
            $found = $today->modify('+' . ($ahead === 0 ? 7 : $ahead) . ' days')->format('Y-m-d');
        }
    }
    if ($found === null) {
        $number = $take('/\b(?:tgl|tanggal)\s*(\d{1,2})\b/iu', fn ($m) => (int) $m[1]);
        if ($number !== null && $number >= 1 && $number <= 31) {
            $candidate = $today->setDate((int) $today->format('Y'), (int) $today->format('n'), $number);
            if ((int) $candidate->format('j') !== $number || $candidate < $today) $candidate = $today->modify('first day of next month')->setDate((int) $today->modify('first day of next month')->format('Y'), (int) $today->modify('first day of next month')->format('n'), $number);
            if ((int) $candidate->format('j') === $number) $found = $candidate->format('Y-m-d');
        }
    }
    return [$found, $text];
}

/** "jam 15.30" or "pukul 9" as written, removed from the text; "HH:MM" and the cleaned text. */
function jev_take_time(string $text): array
{
    if (preg_match('/\b(?:jam|pukul)\s*(\d{1,2})(?:[.:](\d{2}))?(?![\d.:])/iu', $text, $match) !== 1) return [null, $text];
    if ((int) $match[1] > 23 || (int) ($match[2] ?? 0) > 59) return [null, $text];
    return [sprintf('%02d:%02d', (int) $match[1], (int) ($match[2] ?? 0)), trim(preg_replace('/\s+/u', ' ', str_replace($match[0], ' ', $text)) ?? $text)];
}

function jev_clock(string $hour, ?string $minute): ?string
{
    if ((int) $hour > 23 || (int) ($minute ?? 0) > 59) return null;
    return sprintf('%02d:%02d', (int) $hour, (int) ($minute ?? 0));
}

// ----------------------------------------------------------------------- tasks

/** The open board column a quick task lands in: the active board's first column that is not "done". */
function jev_task_container(PDO $db): ?array
{
    $kanban = (new StateStore($db))->get(KANBAN_KEY, ['boards' => []]);
    $boards = array_values(array_filter((array) ($kanban['boards'] ?? []), 'is_array'));
    if ($boards === []) return null;
    $board = $boards[0];
    foreach ($boards as $candidate) if ((string) ($candidate['id'] ?? '') === (string) ($kanban['activeBoardId'] ?? '')) $board = $candidate;
    foreach ((array) ($board['columns'] ?? []) as $column) {
        if (is_array($column) && !tasks_done_column($column)) return ['source' => 'kanban', 'board_id' => (string) $board['id'], 'column_id' => (string) $column['id']];
    }
    return null;
}

function jev_task_write(PDO $db, array $config, string $message): ?array
{
    if (preg_match('/\b(?:jam|pukul)\s*\d{1,2}(?:[.:]\d{2})?\s*[-–]\s*(?:jam\s*)?\d/iu', $message) === 1) return null;
    [$date, $rest] = jev_take_date($message);
    [$time, $rest] = jev_take_time($rest);
    // A clock without a date, an invalid clock or additional clock phrase needs clarification.
    if (($time !== null && ($date === null || preg_match('/\b(?:pagi|siang|sore|malam|am|pm)\b/iu', $rest) === 1)) || preg_match('/\b(?:jam|pukul)\b/iu', $rest) === 1) return null;
    // A clock range or an unreadable date word means a schedule or a judgement call.
    if (preg_match('/\b(?:sampai|sampe|hingga|s\/d)\b|\d\s*-\s*\d/iu', $rest) === 1 || preg_match('/\b(?:minggu|bulan|tahun|taun)\s+(?:depan|ini|lalu)\b/iu', $rest) === 1) return null;
    $title = jev_strip_command($rest, JEV_TASK_WORDS);
    $title = trim($title, " \t\n\r:-,.");
    if (mb_strlen($title) < 3) return null;
    $container = jev_task_container($db);
    if ($container === null) return null;
    $title = mb_strtoupper(mb_substr($title, 0, 1)) . mb_substr($title, 1);
    $input = ['action' => 'create', 'title' => $title] + $container + ($date !== null ? ['due_date' => $date] : []) + ($time !== null ? ['due_time' => $time] : []);
    $saved = jev_tool($db, $config, 'lifeos_tasks', $input);
    if ($saved === null) return null;
    return ['reply' => 'Task dibuat: "' . $title . '"' . ($date !== null ? ', tenggat ' . $date : '') . ($time !== null ? ' jam ' . $time : '') . '.' . ($date !== null ? ' Notifikasi browser perlu diaktifkan dan diizinkan, serta LifeOS harus terbuka.' : ''), 'tool' => 'lifeos_tasks'];
}

/** @return list<array<string,mixed>> */
function jev_open_tasks(PDO $db, array $config): ?array
{
    $tasks = jev_tool($db, $config, 'lifeos_tasks', ['action' => 'list']);
    if (!is_array($tasks)) return null;
    $open = array_values(array_filter($tasks, fn ($task) => is_array($task) && ($task['done'] ?? false) !== true));
    usort($open, fn ($a, $b) => [($a['due_date'] ?? '') === '' || $a['due_date'] === null ? '9999' : $a['due_date']] <=> [($b['due_date'] ?? '') === '' || $b['due_date'] === null ? '9999' : $b['due_date']]);
    return $open;
}

function jev_task_line(array $task, string $today): string
{
    $due = (string) ($task['due_date'] ?? '');
    return '- ' . $task['title'] . ($due !== '' ? ' (' . ($due < $today ? 'telat, ' : '') . $due . ')' : '');
}

function jev_tasks_reply(PDO $db, array $config, string $message): ?array
{
    if (preg_match('/\b(?:minggu|bulan|tahun)\s+(?:ini|depan|lalu)\b|\b(?:prioritas|penting|selesai|completed)\b/iu', $message)) return null;
    [$requestedDate, $rest] = jev_take_date($message);
    $rest = preg_replace('/\b(?:task|tasks|tugas|todo|to-do|gue|gw|aku|saya|apa|aja|saja|yang|semua|daftar|lihat|tampilkan|tolong|dong|ya|gimana|bagaimana|berapa|ada|telat|terlambat|overdue|lewat|ga|gak|nggak|jatuh|tempo)\b/iu', ' ', $rest) ?? $rest;
    if (trim($rest, " \t\n\r?!.,:") !== '') return null;
    if ($requestedDate !== null) {
        $parsed = DateTimeImmutable::createFromFormat('!Y-m-d', $requestedDate);
        if (!$parsed || $parsed->format('Y-m-d') !== $requestedDate) return null;
        if (preg_match('/\b(?:telat|terlambat|overdue|lewat)\b/iu', $message)) return null;
    }
    $open = jev_open_tasks($db, $config);
    if ($open === null) return null;
    $today = api_today();
    $text = mb_strtolower($message);
    $label = 'Task yang masih terbuka';
    if (preg_match('/\b(?:telat|terlambat|overdue|lewat)\b/u', $text) === 1) { $open = array_values(array_filter($open, fn ($task) => ($task['due_date'] ?? '') !== '' && $task['due_date'] < $today)); $label = 'Task yang telat'; }
    else {
        if ($requestedDate !== null) { $open = array_values(array_filter($open, fn ($task) => ($task['due_date'] ?? '') === $requestedDate)); $label = 'Task jatuh tempo ' . ($requestedDate === $today ? 'hari ini' : $requestedDate); }
    }
    if ($open === []) return ['reply' => $label === 'Task yang masih terbuka' ? 'Tidak ada task yang terbuka.' : 'Tidak ada. ' . $label . ': 0.', 'tool' => 'lifeos_tasks'];
    $lines = [$label . ' (' . count($open) . '):'];
    foreach (array_slice($open, 0, 10) as $task) $lines[] = jev_task_line($task, $today);
    if (count($open) > 10) $lines[] = 'dan ' . (count($open) - 10) . ' lainnya.';
    return ['reply' => implode("\n", $lines), 'tool' => 'lifeos_tasks'];
}

function jev_task_done(PDO $db, array $config, string $message): ?array
{
    if (preg_match('/\b(?:belum|batal|jangan|tidak|bukan|gak|nggak|ga|undo)\b/iu', $message)) return null;
    $core = mb_strtolower(trim(preg_replace('/\b(?:udah|sudah|udh|selesai|beres|done|centang|tandai|tandain|task|tugas|ya|dong|gw|gue|tadi|itu|yang)\b/iu', ' ', $message) ?? $message));
    $core = trim(preg_replace('/\s+/u', ' ', $core) ?? $core, " \t\n\r:-.!?");
    if (mb_strlen($core) < 3) return null;
    $open = jev_open_tasks($db, $config);
    if ($open === null) return null;
    $matches = array_values(array_filter($open, function ($task) use ($core) {
        $title = mb_strtolower((string) ($task['title'] ?? ''));
        return mb_strlen($title) >= 3 && (str_contains($title, $core) || str_contains($core, $title));
    }));
    if (count($matches) !== 1) return null;
    $task = $matches[0];
    $ids = ['action' => 'complete', 'id' => (string) $task['id'], 'source' => (string) $task['source']] + ($task['source'] === 'goal' ? ['goal_id' => (string) $task['goal_id']] : ['board_id' => (string) $task['board_id']]);
    return jev_tool($db, $config, 'lifeos_tasks', $ids) === null ? null : ['reply' => 'Task selesai: "' . $task['title'] . '".', 'tool' => 'lifeos_tasks'];
}

function jev_summary_reply(PDO $db, array $config): ?array
{
    $overview = jev_tool($db, $config, 'lifeos_overview', []);
    $open = jev_open_tasks($db, $config);
    if (!is_array($overview) || !isset($overview['tasks'], $overview['habits']) || $open === null) return null;
    $today = api_today();
    $urgent = array_values(array_filter($open, fn ($task) => ($task['due_date'] ?? '') !== '' && $task['due_date'] <= $today));
    $lines = ['Hari ini: ' . (int) $overview['tasks']['open'] . ' task terbuka, ' . (int) $overview['tasks']['overdue'] . ' telat, ' . (int) $overview['tasks']['due_today'] . ' jatuh tempo hari ini.'];
    foreach (array_slice($urgent, 0, 6) as $task) $lines[] = jev_task_line($task, $today);
    $lines[] = 'Habit: ' . (int) $overview['habits']['completed_today'] . ' dari ' . (int) $overview['habits']['total_today'] . ' selesai.';
    return ['reply' => implode("\n", $lines), 'tool' => 'lifeos_overview'];
}

function jev_habits_reply(PDO $db, array $config): ?array
{
    $data = jev_tool($db, $config, 'lifeos_habits', ['action' => 'today']);
    if (!is_array($data) || !isset($data['habits']) || !is_array($data['habits'])) return null;
    if ($data['habits'] === []) return ['reply' => 'Belum ada habit.', 'tool' => 'lifeos_habits'];
    $done = count(array_filter($data['habits'], fn ($habit) => $habit['done']));
    $lines = ['Habit hari ini (' . $done . ' dari ' . count($data['habits']) . ' selesai):'];
    foreach ($data['habits'] as $habit) $lines[] = '- ' . $habit['name'] . ': ' . ($habit['done'] ? 'selesai' : 'belum');
    return ['reply' => implode("\n", $lines), 'tool' => 'lifeos_habits'];
}

// -------------------------------------------------------------------- schedule

/** "meeting jam 10 sampai 11 besok" -> title, date and both times; null unless all of them are plain. */
function jev_schedule_parts(string $message): ?array
{
    [$date, $rest] = jev_take_date($message);
    if ($date === null) return null;
    $range = '/(?:\b(?:jam|pukul)\s*)?(\d{1,2})(?:[.:](\d{2}))?\s*(?:-|–|sampai|sampe|s\/d|hingga)\s*(?:\b(?:jam|pukul)\s*)?(\d{1,2})(?:[.:](\d{2}))?/iu';
    if (preg_match($range, $rest, $match) !== 1) return null;
    // A bare number pair with no "jam" and no clock punctuation is not a time ("2-3 hari").
    if (!preg_match('/\b(?:jam|pukul)\b/iu', $rest) && !str_contains($match[0], ':') && !str_contains($match[0], '.')) return null;
    $start = jev_clock($match[1], $match[2] ?? null);
    $end = jev_clock($match[3], $match[4] ?? null);
    // Hours before seven are ambiguous (3 pagi or 3 sore); the model asks.
    if ($start === null || $end === null || $end <= $start || (int) $match[1] < 7 && preg_match('/\b(?:pagi|dini|subuh)\b/iu', $rest) !== 1) return null;
    $title = trim(str_replace($match[0], ' ', $rest));
    $title = trim(preg_replace('/\b(?:jam|pukul|dari|jadwalin|jadwalkan|jadwal|tolong|ada|gw|gue|aku|ya|dong)\b/iu', ' ', $title) ?? $title);
    $title = trim(preg_replace('/\s+/u', ' ', $title) ?? $title, " \t\n\r:-,.");
    if (mb_strlen($title) < 3) return null;
    return ['title' => mb_strtoupper(mb_substr($title, 0, 1)) . mb_substr($title, 1), 'date' => $date, 'start_time' => $start, 'end_time' => $end];
}

function jev_schedule_write(PDO $db, array $config, string $message): ?array
{
    $parts = jev_schedule_parts($message);
    if ($parts === null) return null;
    $saved = jev_tool($db, $config, 'schedule', ['action' => 'create'] + $parts);
    if (!is_array($saved) || ($saved['saved'] ?? false) !== true) return null;
    return ['reply' => 'Jadwal tersimpan: ' . $parts['title'] . ', ' . $parts['date'] . ' ' . $parts['start_time'] . '–' . $parts['end_time'] . '.', 'tool' => 'schedule'];
}

function jev_schedule_reply(PDO $db, array $config, string $message): ?array
{
    $today = new DateTimeImmutable(api_today());
    $input = ['action' => 'list'];
    $label = '7 hari ke depan';
    if (preg_match('/\b(?:minggu|pekan)\s+ini\b/iu', $message) === 1) { $input += ['from' => $today->format('Y-m-d'), 'to' => $today->modify('+6 days')->format('Y-m-d')]; $label = 'minggu ini'; }
    else {
        [$date] = jev_take_date($message);
        if ($date !== null) { $input['date'] = $date; $label = $date; }
    }
    $data = jev_tool($db, $config, 'schedule', $input);
    if (!is_array($data) || !isset($data['events'])) return null;
    if ($data['events'] === []) return ['reply' => 'Tidak ada jadwal untuk ' . $label . '.', 'tool' => 'schedule'];
    $lines = ['Jadwal ' . $label . ':'];
    foreach (array_slice($data['events'], 0, 12) as $event) $lines[] = '- ' . $event['date'] . ' ' . $event['start_time'] . '–' . $event['end_time'] . ' ' . $event['title'];
    return ['reply' => implode("\n", $lines), 'tool' => 'schedule'];
}

// ------------------------------------------------------------ packages, ledger

function jev_packages_reply(PDO $db, array $config, string $message): ?array
{
    $list = preg_match('/\b(?:apa aja|apa saja|daftar|list|lagi jalan|yang dipantau|dilacak)\b/iu', $message) === 1;
    $data = jev_tool($db, $config, 'packages', ['action' => $list ? 'list' : 'check']);
    if (!is_array($data) || !isset($data['packages']) || !is_array($data['packages'])) return null;
    if ($data['packages'] === []) return ['reply' => 'Tidak ada paket yang sedang dipantau.', 'tool' => 'packages'];
    $lines = [$list ? 'Paket yang dipantau:' : 'Status paket:'];
    foreach ($data['packages'] as $package) {
        $status = (string) ($package['problem'] ?? $package['status'] ?? '');
        $update = (string) ($package['last_update'] ?? '');
        $lines[] = '- ' . $package['item'] . ' (' . $package['courier'] . ' ' . $package['resi'] . '): ' . ($status !== '' ? $status : '-') . ($update !== '' && ($package['problem'] ?? '') === '' ? ', ' . $update : '') . (($package['delivered'] ?? false) === true ? '. Sudah sampai, tidak dipantau lagi.' : '');
    }
    return ['reply' => implode("\n", $lines), 'tool' => 'packages'];
}

function jev_recent_reply(PDO $db, array $config, string $message): ?array
{
    $limit = preg_match('/\b(\d{1,2})\s+(?:transaksi\s+)?terakhir\b/iu', $message, $match) === 1 ? max(1, min(15, (int) $match[1])) : 5;
    $rows = jev_tool($db, $config, 'moneyline', ['action' => 'recent', 'limit' => $limit]);
    if (!is_array($rows)) return null;
    if ($rows === []) return ['reply' => 'Belum ada transaksi tercatat.', 'tool' => 'moneyline'];
    $lines = [count($rows) . ' transaksi terakhir:'];
    foreach ($rows as $row) $lines[] = '- ' . ($row['date'] ?? '') . ' ' . $row['name'] . ': ' . preflight_rupiah((float) $row['amount']) . (($row['wallet'] ?? '') !== '' ? ' (' . $row['wallet'] . ')' : '');
    return ['reply' => implode("\n", $lines), 'tool' => 'moneyline'];
}


// ------------------------------------------------------- balance corrections, transfers

/** Money intents sit at Jev's risk score of 2 by definition; the tool's own approval rule still decides. */
const JEV_MONEY_MAX_RISK = 2.25;

/** Wallets named in the message, in the order they appear. @return list<string> */
function jev_wallets_in(string $text): array
{
    $text = mb_strtolower($text);
    $at = [];
    foreach (PREFLIGHT_WALLETS as [$alias, $label]) {
        if (preg_match('/(?<![\p{L}\p{N}])' . preg_quote($alias, '/') . '(?![\p{L}\p{N}])/u', $text, $match, PREG_OFFSET_CAPTURE) !== 1) continue;
        $position = (int) $match[0][1];
        if (!isset($at[$label]) || $position < $at[$label]) $at[$label] = $position;
    }
    asort($at);
    return array_keys($at);
}

/** "benerin saldo cash 275" -> Cash is really Rp275.000; the difference is written as one adjustment row. */
function jev_reconcile_write(PDO $db, array $config, string $message): ?array
{
    $wallets = jev_wallets_in($message);
    if (count($wallets) !== 1) return null;
    $text = mb_strtolower($message);
    foreach (PREFLIGHT_WALLETS as [$alias]) $text = str_replace($alias, ' ', $text);
    if (preg_match('/(?:rp\.?\s*)?(\d[\d.,]*)\s*(jt|juta|rb|ribu|k)?/iu', $text, $match) !== 1) return null;
    $real = preflight_parse_rupiah($match[1], $match[2] ?? '');
    if ($real <= 0) return null;
    $input = ['action' => 'reconcile', 'wallet' => $wallets[0], 'real_amount' => $real];
    if (assistant_call_needs_approval($config, 'moneyline', $input)) return null;
    $data = jev_tool($db, $config, 'moneyline', $input);
    if (!is_array($data) || !isset($data['saved'])) return null;
    if ($data['saved'] !== true) return ['reply' => 'Saldo ' . $data['wallet'] . ' sudah sama: ' . preflight_rupiah((float) $data['real']) . '. Tidak ada yang diubah.', 'tool' => 'moneyline'];
    return ['reply' => 'Saldo ' . $data['wallet'] . ' dibenerin ke ' . preflight_rupiah((float) $data['real']) . ' (dari ' . preflight_rupiah((float) $data['recorded']) . ', penyesuaian ' . preflight_rupiah(abs((float) $data['adjustment'])) . ').', 'tool' => 'moneyline'];
}

/** "transfer bca ke dana 100rb, admin 2500": the first wallet sends, the second receives. */
function jev_transfer_write(PDO $db, array $config, string $message): ?array
{
    $wallets = jev_wallets_in($message);
    if (count($wallets) !== 2) return null;
    $text = mb_strtolower($message);
    $fee = 0;
    if (preg_match('/\badmin(?:\s*fee)?\s*(?:rp\.?\s*)?(\d[\d.,]*)\s*(jt|juta|rb|ribu|k)?/iu', $text, $match) === 1) {
        $fee = preflight_parse_rupiah($match[1], $match[2] ?? '');
        $text = str_replace($match[0], ' ', $text);
    }
    foreach (PREFLIGHT_WALLETS as [$alias]) $text = str_replace($alias, ' ', $text);
    if (preg_match('/(?:rp\.?\s*)?(\d[\d.,]*)\s*(jt|juta|rb|ribu|k)?/iu', $text, $match) !== 1) return null;
    $amount = preflight_parse_rupiah($match[1], $match[2] ?? '');
    if ($amount <= 0) return null;
    // "X ke Y" and "dari X ke Y" both send from the first wallet. "ke X dari Y" is the other way round.
    $lower = mb_strtolower($message);
    $reversed = preg_match('/\bke\s+\S+(?:\s+\S+)?\s+dari\b/u', $lower) === 1;
    [$from, $to] = $reversed ? [$wallets[1], $wallets[0]] : [$wallets[0], $wallets[1]];
    $input = ['action' => 'transfer', 'from_wallet' => $from, 'to_wallet' => $to, 'amount' => $amount] + ($fee > 0 ? ['admin_fee' => $fee] : []);
    if (assistant_call_needs_approval($config, 'moneyline', $input)) return null;
    $data = jev_tool($db, $config, 'moneyline', $input);
    if (!is_array($data) || ($data['saved'] ?? false) !== true) return null;
    return ['reply' => 'Transfer tercatat: ' . $data['from'] . ' ke ' . $data['to'] . ' ' . preflight_rupiah((float) $data['amount']) . ((float) $data['admin_fee'] > 0 ? ', biaya admin ' . preflight_rupiah((float) $data['admin_fee']) : '') . '.', 'tool' => 'moneyline'];
}


/** Jev's replies are plain rules, so the user's name is added the same way every time. */
function jev_address_reply(string $reply, string $name): string
{
    return str_contains($reply, "\n") ? 'Siap, ' . $name . ":\n" . $reply : 'Siap, ' . $name . '. ' . $reply;
}


// ----------------------------------------------- debts, bills and packages
//
// These take the message apart completely: if anything is left over that no rule explained,
// the handler returns null and the model decides.

const JEV_NOT_A_PERSON = ['gw', 'gue', 'gua', 'aku', 'saya', 'dia', 'ini', 'itu', 'yang', 'utang', 'hutang', 'bayar', 'lunas', 'udah', 'sudah', 'tolong', 'catat', 'catatin', 'cash', 'tunai', 'bca', 'ovo', 'dana', 'jago', 'seabank'];

/**
 * Amount, wallet and what is left of the text (lower case, money words gone).
 *
 * @return array{amount:?int, wallet:?string, rest:string}|null
 */
function jev_money_parts(string $message): ?array
{
    $wallets = jev_wallets_in($message);
    if (count($wallets) > 1) return null;
    $text = mb_strtolower(trim($message, " \t\n\r.!?"));
    foreach (PREFLIGHT_WALLETS as [$alias]) $text = preg_replace('/(?<![\p{L}\p{N}])' . preg_quote($alias, '/') . '(?![\p{L}\p{N}])/u', ' ', $text) ?? $text;
    $amount = null;
    if (preg_match('/(?:rp\.?\s*)?(\d[\d.,]*)\s*(jt|juta|rb|ribu|k)?(?![\p{L}\p{N}])/iu', $text, $match) === 1) {
        $amount = preflight_parse_rupiah($match[1], $match[2] ?? '');
        if ($amount <= 0) return null;
        $text = str_replace($match[0], ' ', $text);
    }
    $text = preg_replace('/(?<![\p{L}])(?:pake|pakai|via|lewat|wallet|rupiah|duit|uang|sebesar|senilai|dong|ya|nih|aja|tadi)(?![\p{L}])/u', ' ', $text) ?? $text;
    return ['amount' => $amount, 'wallet' => $wallets[0] ?? null, 'rest' => trim(preg_replace('/\s+/u', ' ', $text) ?? $text)];
}

function jev_person(string $name): ?string
{
    $name = trim($name);
    if (mb_strlen($name) < 2 || in_array($name, JEV_NOT_A_PERSON, true)) return null;
    return mb_strtoupper(mb_substr($name, 0, 1)) . mb_substr($name, 1);
}

/**
 * The debt a message describes, when every word of it is explained.
 *
 * @return array{action:string, direction:string, person:string, wallet:string, amount:?int}|null
 */
function jev_debt_parse(string $message): ?array
{
    $parts = jev_money_parts($message);
    if ($parts === null || $parts['wallet'] === null) return null;
    $text = preg_replace('/^(?:tolong\s+)?(?:catat(?:in)?\s+)?/u', '', $parts['rest']) ?? $parts['rest'];
    $who = '([\p{L}]+)';
    $me = '(?:gw|gue|gua|aku|saya)';
    // [action, direction, pattern]; the last group of every pattern is whatever follows, which must be empty.
    $patterns = [
        ['add', 'owed_to_me', '/^' . $who . '\s+(?:ngutang|utang|hutang|minjem|pinjem|minjam)\s+(?:ke\s+)?' . $me . '(.*)$/u'],
        ['add', 'owed_to_me', '/^' . $me . '\s+(?:talangin|nalangin|nombokin|pinjemin|minjemin|pinjamin|ngutangin|utangin)\s+' . $who . '(.*)$/u'],
        ['add', 'i_owe', '/^' . $me . '\s+(?:minjem|pinjem|minjam|ngutang|utang|hutang)\s+(?:ke|dari|sama)\s+' . $who . '(.*)$/u'],
        ['paid', 'i_owe', '/^' . $me . '\s+(?:udah\s+|sudah\s+)?(?:bayar|bayarin|lunasin|nyicil|cicil)\s+(?:utang|hutang)\s+(?:ke\s+)?' . $who . '(.*)$/u'],
        ['paid', 'owed_to_me', '/^' . $who . '\s+(?:udah\s+|sudah\s+)?(?:bayar|ngebayar|nyicil|cicil|lunas|transfer)(.*)$/u'],
    ];
    foreach ($patterns as [$action, $direction, $pattern]) {
        if (preg_match($pattern, $text, $match) !== 1) continue;
        $person = jev_person($match[1]);
        if ($person === null || trim($match[2]) !== '') return null;
        if ($action === 'add' && $parts['amount'] === null) return null;
        return ['action' => $action, 'direction' => $direction, 'person' => $person, 'wallet' => $parts['wallet'], 'amount' => $parts['amount']];
    }
    return null;
}

/** "andi utang gw 50rb jago", "gw talangin budi 30rb cash", "najwa bayar 50rb jago", "najwa lunas cash". */
function jev_debt_write(PDO $db, array $config, string $message): ?array
{
    $debt = jev_debt_parse($message);
    if ($debt === null) return null;
    ['action' => $action, 'direction' => $direction, 'person' => $person] = $debt;
    $input = ['action' => $action, 'person' => $person, 'direction' => $direction, 'wallet' => $debt['wallet']] + ($debt['amount'] !== null ? ['amount' => $debt['amount']] : []);
    if (assistant_call_needs_approval($config, 'debts', $input)) return null;
    $data = jev_tool($db, $config, 'debts', $input);
    if (!is_array($data)) return null;
    if (($data['saved'] ?? false) !== true) {
        return ['reply' => ($data['duplicate'] ?? false) === true ? 'Utang yang sama untuk ' . $person . ' baru saja dicatat, jadi tidak dicatat dua kali.' : 'Tidak ada utang terbuka untuk ' . $person . '.', 'tool' => 'debts'];
    }
    if ($action === 'add') {
        return ['reply' => $direction === 'owed_to_me'
            ? 'Piutang dicatat: ' . $person . ' utang ' . preflight_rupiah((float) $data['amount']) . ' ke kamu. Saldo ' . $data['wallet'] . ' berkurang.'
            : 'Utang dicatat: kamu utang ' . preflight_rupiah((float) $data['amount']) . ' ke ' . $person . '. Saldo ' . $data['wallet'] . ' bertambah.', 'tool' => 'debts'];
    }
    return ['reply' => 'Pembayaran dicatat: ' . ($direction === 'owed_to_me' ? $person . ' bayar ' : 'kamu bayar ke ' . $person . ' ') . preflight_rupiah((float) $data['paid']) . ' lewat ' . $data['wallet'] . '. ' . ($data['settled'] ? 'Sudah lunas.' : 'Sisa ' . preflight_rupiah((float) $data['remaining']) . '.'), 'tool' => 'debts'];
}

/** "netflix 54rb dana tiap tanggal 5" adds; "stop netflix" and "lanjutin netflix" pause and resume a listed bill. */
function jev_recurring_write(PDO $db, array $config, string $message): ?array
{
    $text = mb_strtolower(trim($message, " \t\n\r.!?"));
    if (preg_match('/^(?:tolong\s+)?(stop|setop|berhenti|hentikan|matiin|jeda|pause|batalin|lanjut|lanjutin|aktifin|nyalain|resume)\s+(?:langganan\s+|tagihan\s+)?(.+)$/u', $text, $match) === 1) {
        $resume = in_array($match[1], ['lanjut', 'lanjutin', 'aktifin', 'nyalain', 'resume'], true);
        $list = jev_tool($db, $config, 'recurring', ['action' => 'list']);
        if (!is_array($list)) return null;
        $names = array_map(fn ($row) => (string) $row['name'], array_merge((array) ($list['active'] ?? []), (array) ($list['paused'] ?? [])));
        $hits = array_values(array_filter($names, fn ($name) => mb_strtolower($name) === trim($match[2])));
        if (count($hits) !== 1) return null;
        $input = ['action' => $resume ? 'resume' : 'stop', 'name' => $hits[0]];
        if (assistant_call_needs_approval($config, 'recurring', $input)) return null;
        $done = jev_tool($db, $config, 'recurring', $input);
        return is_array($done) && ($done['saved'] ?? false) === true ? ['reply' => 'Langganan ' . $hits[0] . ($resume ? ' dilanjutkan.' : ' dijeda.'), 'tool' => 'recurring'] : null;
    }
    if (preg_match('/\b(?:tiap|setiap|per)\s+(?:bulan\s+)?(?:tanggal|tgl)\s*(\d{1,2})\b/u', $text, $day) !== 1 || (int) $day[1] < 1 || (int) $day[1] > 31) return null;
    $parts = jev_money_parts(str_replace($day[0], ' ', $text));
    if ($parts === null || $parts['wallet'] === null || $parts['amount'] === null) return null;
    $name = trim(preg_replace('/(?<![\p{L}])(?:tolong|catat|catatin|tambah|tambahin|bikin|bikinin|buat|langganan|tagihan|rutin|bulanan|bayar|tiap bulan)(?![\p{L}])/u', ' ', $parts['rest']) ?? '');
    $name = trim(preg_replace('/\s+/u', ' ', $name) ?? $name);
    if (mb_strlen($name) < 2 || count(explode(' ', $name)) > 4) return null;
    $name = mb_strtoupper(mb_substr($name, 0, 1)) . mb_substr($name, 1);
    $input = ['action' => 'add', 'name' => $name, 'amount' => $parts['amount'], 'wallet' => $parts['wallet'], 'day_of_month' => (int) $day[1]];
    if (assistant_call_needs_approval($config, 'recurring', $input)) return null;
    $saved = jev_tool($db, $config, 'recurring', $input);
    if (!is_array($saved)) return null;
    if (($saved['saved'] ?? false) !== true) return ['reply' => $name . ' sudah ada di daftar langganan, jadi tidak ditambah dua kali.', 'tool' => 'recurring'];
    return ['reply' => 'Langganan dicatat: ' . $name . ', ' . preflight_rupiah((float) $saved['amount']) . ' tiap tanggal ' . $saved['day_of_month'] . ' lewat ' . $saved['wallet'] . '.', 'tool' => 'recurring'];
}

/** "track paket JX1234567 jnt sepatu" adds; "hapus resi JX1234567" stops tracking; checks are answered as reads. */
function jev_package_write(PDO $db, array $config, string $message): ?array
{
    $text = trim($message, " \t\n\r.!?");
    if (preg_match('/\b(?:cek|status|sampai mana|sampe mana|apa aja|apa saja|lagi jalan|daftar|list)\b/iu', $text) === 1) return jev_packages_reply($db, $config, $message);
    $tokens = preg_split('/\s+/u', $text, -1, PREG_SPLIT_NO_EMPTY) ?: [];
    $resi = '';
    foreach ($tokens as $token) if (preg_match('/^(?=[A-Za-z0-9]*\d)[A-Za-z0-9]{8,30}$/', $token) === 1) { $resi = $token; break; }
    if ($resi === '') return null;
    if (preg_match('/\b(?:hapus|stop|gausah|ga usah|nggak usah|berhenti|udah sampe|sudah sampai|udah sampai)\b/iu', $text) === 1) {
        $input = ['action' => 'done', 'resi' => $resi];
        if (assistant_call_needs_approval($config, 'packages', $input)) return null;
        $done = jev_tool($db, $config, 'packages', $input);
        if (!is_array($done)) return null;
        return ['reply' => ($done['removed'] ?? false) === true ? 'Paket ' . $done['item'] . ' (' . $done['resi'] . ') tidak dipantau lagi.' : 'Resi ' . strtoupper($resi) . ' memang tidak sedang dipantau.', 'tool' => 'packages'];
    }
    $courier = '';
    $used = [$resi];
    foreach ($tokens as $i => $token) {
        $pair = isset($tokens[$i + 1]) ? $token . ' ' . $tokens[$i + 1] : '';
        if ($pair !== '' && packages_courier($pair) !== '') { $courier = $pair; array_push($used, $token, $tokens[$i + 1]); break; }
        if (packages_courier($token) !== '') { $courier = $token; $used[] = $token; break; }
    }
    if ($courier === '') return null;
    $filler = ['track', 'tracking', 'pantau', 'pantauin', 'paket', 'resi', 'tolong', 'ini', 'gw', 'gue', 'nomor', 'no', 'pake', 'via', 'lewat', 'kurir', 'isinya', 'isi', 'barang', 'dari', 'catat', 'catatin', 'tambah', 'tambahin'];
    $item = trim(implode(' ', array_filter($tokens, fn ($token) => !in_array($token, $used, true) && !in_array(mb_strtolower($token), $filler, true))));
    $input = ['action' => 'add', 'resi' => $resi, 'courier' => $courier] + ($item !== '' ? ['item' => $item] : []);
    if (assistant_call_needs_approval($config, 'packages', $input)) return null;
    $saved = jev_tool($db, $config, 'packages', $input);
    if (!is_array($saved)) return null;
    if (($saved['saved'] ?? false) !== true) return ['reply' => 'Resi ' . strtoupper($resi) . ' sudah dipantau.', 'tool' => 'packages'];
    return ['reply' => 'Paket dipantau: ' . $saved['item'] . ' (' . $saved['courier'] . ' ' . $saved['resi'] . '). Bilang "cek paket" untuk lihat statusnya.', 'tool' => 'packages'];
}
