<?php

declare(strict_types=1);

// Habits as Notion tasks: which habits are due, creating a task a day, two-way Done, tasks deleted
// by hand, and what deleting a habit does. In-memory SQLite and a fake Notion transport: no
// config.php, no network, no real Notion.
putenv('LIFEOS_TIMEZONE=UTC');
require_once dirname(__DIR__) . '/lib/habit_notion.php';

$checks = 0;
function check(bool $condition, string $label): void
{
    global $checks;
    if (!$condition) { fwrite(STDERR, "FAIL: $label\n"); exit(1); }
    $checks++;
}

/** Just enough of the Notion pages API for a task database. */
final class FakeNotion
{
    /** @var array<string,array{properties:array,trashed:bool,parent:string}> */
    public array $pages = [];
    public array $schema = ['Name' => ['type' => 'title'], 'Due Date' => ['type' => 'date'], 'Done' => ['type' => 'checkbox'], 'Tipe' => ['type' => 'select']];
    public int $requests = 0;
    public bool $down = false;          // every call answers 503
    public bool $failWrites = false;    // creating, changing and trashing pages answers 503; reading still works
    public bool $failCreates = false;   // only creating pages answers 503
    public array $hidden = [];          // page ids a query leaves out, as Notion's index sometimes does
    public int $queryPageSize = 100;
    private int $seq = 0;

    public function http(string $method, string $url, array $headers, ?string $body): array
    {
        $this->requests++;
        if ($this->down) return ['status' => 503, 'body' => json_encode(['message' => 'unavailable'])];
        $path = (string) parse_url($url, PHP_URL_PATH);
        $data = $body === null ? [] : (json_decode($body, true) ?? []);
        if ($method === 'GET' && str_contains($path, '/data_sources/')) return $this->ok(['properties' => $this->schema]);
        if ($method === 'GET' && preg_match('#^/v1/pages/([^/]+)$#', $path, $match)) {
            return isset($this->pages[$match[1]]) ? $this->ok($this->shape($match[1])) : ['status' => 404, 'body' => json_encode(['message' => 'missing'])];
        }
        if ($method === 'POST' && preg_match('#^/v1/data_sources/([^/]+)/query$#', $path)) return $this->query($data);
        $isWrite = $path === '/v1/pages' ? $method === 'POST' : ($method === 'PATCH' && str_starts_with($path, '/v1/pages/'));
        if ($isWrite && ($this->failWrites || ($this->failCreates && $method === 'POST'))) return ['status' => 503, 'body' => json_encode(['message' => 'unavailable'])];
        if ($method === 'POST' && $path === '/v1/pages') {
            $id = 'page' . (++$this->seq);
            $this->pages[$id] = ['properties' => $data['properties'], 'trashed' => false, 'parent' => (string) ($data['parent']['data_source_id'] ?? '')];
            return $this->ok(['id' => $id]);
        }
        if ($method === 'PATCH' && preg_match('#^/v1/pages/([^/]+)$#', $path, $match)) {
            $id = $match[1];
            if (!isset($this->pages[$id])) return ['status' => 404, 'body' => json_encode(['message' => 'missing'])];
            if ($this->pages[$id]['trashed']) return ['status' => 400, 'body' => json_encode(['message' => "Can't edit block that is archived."])];
            if (!empty($data['in_trash'])) $this->pages[$id]['trashed'] = true;
            if (isset($data['properties'])) $this->pages[$id]['properties'] = array_merge($this->pages[$id]['properties'], $data['properties']);
            return $this->ok(['id' => $id]);
        }
        return ['status' => 404, 'body' => json_encode(['message' => "unhandled $method $path"])];
    }

    private function ok(array $payload): array { return ['status' => 200, 'body' => json_encode($payload)]; }

    /** A page the way Notion answers with it (properties carry their type and plain text). */
    private function shape(string $id): array
    {
        $page = $this->pages[$id];
        $properties = [];
        foreach ($page['properties'] as $name => $value) {
            if (isset($value['title'])) $properties[$name] = ['type' => 'title', 'title' => array_map(fn ($span) => ['plain_text' => $span['text']['content']], $value['title'])];
            elseif (isset($value['date'])) $properties[$name] = ['type' => 'date', 'date' => $value['date']];
            elseif (array_key_exists('checkbox', $value)) $properties[$name] = ['type' => 'checkbox', 'checkbox' => $value['checkbox']];
            elseif (isset($value['select'])) $properties[$name] = ['type' => 'select', 'select' => $value['select']];
        }
        return ['object' => 'page', 'id' => $id, 'in_trash' => $page['trashed'], 'parent' => ['type' => 'data_source_id', 'data_source_id' => $page['parent']], 'properties' => $properties];
    }

    private function query(array $data): array
    {
        $from = $to = $tag = $dateColumn = null;
        foreach ($data['filter']['and'] ?? [] as $clause) {
            if (isset($clause['date']['on_or_after'])) { $dateColumn = $clause['property']; $from = $clause['date']['on_or_after']; }
            if (isset($clause['date']['on_or_before'])) $to = $clause['date']['on_or_before'];
            if (isset($clause['select']['equals'])) $tag = [$clause['property'], $clause['select']['equals']];
        }
        $matches = [];
        foreach ($this->pages as $id => $page) {
            if ($page['trashed'] || in_array($id, $this->hidden, true)) continue;
            $day = $page['properties'][$dateColumn]['date']['start'] ?? null;
            if ($day === null || $day < $from || $day > $to) continue;
            if ($tag !== null && ($page['properties'][$tag[0]]['select']['name'] ?? null) !== $tag[1]) continue;
            $matches[] = $id;
        }
        $start = (int) ($data['start_cursor'] ?? 0);
        $slice = array_slice($matches, $start, $this->queryPageSize);
        $more = $start + $this->queryPageSize < count($matches);
        return $this->ok(['results' => array_map(fn ($id) => $this->shape($id), $slice), 'has_more' => $more, 'next_cursor' => $more ? (string) ($start + $this->queryPageSize) : null]);
    }

    /** @return list<string> titles of the pages that are not in the trash */
    public function live(): array
    {
        $titles = [];
        foreach ($this->pages as $page) if (!$page['trashed']) $titles[] = $page['properties'][$this->titleColumn()]['title'][0]['text']['content'];
        sort($titles);
        return $titles;
    }

    public function titleColumn(): string
    {
        foreach ($this->schema as $name => $property) if ($property['type'] === 'title') return $name;
        return 'Name';
    }
}

$db = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
$db->exec('CREATE TABLE habits (id INTEGER PRIMARY KEY, name TEXT, category TEXT DEFAULT \'\', color TEXT DEFAULT \'\', icon TEXT DEFAULT \'\', created_at TEXT, archived INTEGER DEFAULT 0, user_id INTEGER NOT NULL DEFAULT 1, repeat_kind TEXT NOT NULL DEFAULT \'daily\', repeat_days TEXT NOT NULL DEFAULT \'\', repeat_every INTEGER NOT NULL DEFAULT 1)');
$db->exec('CREATE TABLE habit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, habit_id INTEGER, log_date TEXT, done INTEGER, created_at TEXT, user_id INTEGER NOT NULL DEFAULT 1, UNIQUE(habit_id, log_date))');
$db->exec("CREATE TABLE habit_notion_pages (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL DEFAULT 1, habit_id INTEGER NOT NULL, log_date TEXT NOT NULL, page_id TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'synced', created_at INTEGER NOT NULL, synced_title TEXT NOT NULL DEFAULT '', synced_done INTEGER NOT NULL DEFAULT 0, UNIQUE(user_id, habit_id, log_date))");
$db->exec('CREATE TABLE assistant_settings (user_id INTEGER PRIMARY KEY, provider TEXT NOT NULL DEFAULT \'\', model TEXT NOT NULL DEFAULT \'\', base_url TEXT NOT NULL DEFAULT \'\', api_secret TEXT NULL, n8n_url TEXT NOT NULL DEFAULT \'\', n8n_secret TEXT NULL, notion_secret TEXT NULL, typesafe_secret TEXT NULL, waha_url TEXT NOT NULL DEFAULT \'\', waha_session TEXT NOT NULL DEFAULT \'\', waha_secret TEXT NULL, waha_owner TEXT NOT NULL DEFAULT \'\', binderbyte_secret TEXT NULL, notion_version TEXT NOT NULL DEFAULT \'2025-09-03\', system_prompt TEXT NOT NULL DEFAULT \'\', enabled_tools TEXT NOT NULL DEFAULT \'\', confirm_mutations INTEGER NOT NULL DEFAULT 1, updated_at TEXT NULL)');
$GLOBALS['life_os_request_user_id'] = 1;
$spawned = 0;
$GLOBALS['habit_notion_spawn'] = function () use (&$spawned): bool { $spawned++; return true; };

$addHabit = static function (PDO $db, int $id, string $name, string $created = '2026-01-01', string $kind = 'daily', string $days = '', int $every = 1, int $user = 1): void {
    $db->prepare('INSERT INTO habits (id, name, created_at, repeat_kind, repeat_days, repeat_every, user_id) VALUES (?, ?, ?, ?, ?, ?, ?)')->execute([$id, $name, $created, $kind, $days, $every, $user]);
};
$log = static fn (PDO $db, int $habit, string $date, bool $done) => $done
    ? $db->exec("INSERT OR IGNORE INTO habit_logs (habit_id, log_date, done, created_at) VALUES ($habit, '$date', 1, 'x')")
    : $db->exec("DELETE FROM habit_logs WHERE habit_id = $habit AND log_date = '$date'");
$logged = static fn (PDO $db, int $habit, string $date): bool => (int) $db->query("SELECT COUNT(*) FROM habit_logs WHERE habit_id = $habit AND log_date = '$date' AND done = 1")->fetchColumn() === 1;
$pagesFor = static fn (PDO $db, int $habit): array => $db->query("SELECT log_date, page_id, status FROM habit_notion_pages WHERE habit_id = $habit ORDER BY log_date")->fetchAll();
$pageOf = static fn (PDO $db, int $habit, string $date): string => (string) $db->query("SELECT page_id FROM habit_notion_pages WHERE habit_id = $habit AND log_date = '$date'")->fetchColumn();
$find = static function (FakeNotion $n, string $title, string $date): ?array {
    foreach ($n->pages as $page) {
        if (!$page['trashed'] && $page['properties'][$n->titleColumn()]['title'][0]['text']['content'] === $title && ($page['properties']['Due Date']['date']['start'] ?? null) === $date) return $page;
    }
    return null;
};
$noPause = static function (): void {};
$notion = new FakeNotion();
$client = new NotionClient('test-token', NOTION_DEFAULT_VERSION, [$notion, 'http']);
$sync = static fn (string $day) => habit_notion_sync($GLOBALS["db"], $GLOBALS["client"], "ds1", $day, $GLOBALS["noPause"]);

// ── which habits are due ────────────────────────────────────────────────────
$monday = '2026-11-02';
$weekly = ['repeat_kind' => 'weekly', 'repeat_days' => '1,3,5'];
check(habit_is_due(['repeat_kind' => 'daily'], $monday) && habit_is_due([], $monday), 'a habit with no schedule is due every day');
check(habit_is_due($weekly, '2026-11-02') && !habit_is_due($weekly, '2026-11-03') && habit_is_due($weekly, '2026-11-04') && !habit_is_due($weekly, '2026-11-08'), 'a weekly habit is due on its weekdays only (Monday is 1, Sunday is 7)');
$everyThird = ['repeat_kind' => 'every', 'repeat_every' => 3, 'created_at' => '2026-10-30T10:00:00Z'];
check(habit_is_due($everyThird, '2026-10-30') && !habit_is_due($everyThird, '2026-10-31') && habit_is_due($everyThird, '2026-11-02') && !habit_is_due($everyThird, '2026-10-29'), 'an every-3-days habit is due every third day from the day it was made, and never before');
check(habit_repeat_input([]) === ['repeat_kind' => 'daily', 'repeat_days' => '', 'repeat_every' => 1], 'a new habit is daily');
check(habit_repeat_input(['repeat_kind' => 'weekly', 'repeat_days' => [5, 1, 1, 3]]) === ['repeat_kind' => 'weekly', 'repeat_days' => '1,3,5', 'repeat_every' => 1], 'weekdays are sorted and de-duplicated');
check(habit_repeat_input(['repeat_kind' => 'weekly', 'repeat_days' => [1, 2, 3, 4, 5, 6, 7]])['repeat_kind'] === 'daily', 'all seven weekdays is just every day');
check(habit_repeat_input(['repeat_every' => 4], ['repeat_kind' => 'every', 'repeat_days' => '', 'repeat_every' => 2])['repeat_every'] === 4, 'what is left out keeps its current value');
foreach ([['repeat_kind' => 'monthly'], ['repeat_kind' => 'weekly', 'repeat_days' => []], ['repeat_kind' => 'weekly', 'repeat_days' => [8]], ['repeat_kind' => 'every', 'repeat_every' => 1], ['repeat_kind' => 'every', 'repeat_every' => 91]] as $bad) {
    try { habit_repeat_input($bad); check(false, 'a bad schedule is rejected: ' . json_encode($bad)); }
    catch (ApiException $error) { check($error->status === 422, 'a bad schedule is rejected: ' . json_encode($bad)); }
}

// ── column mapping adapts to the database ───────────────────────────────────
$columns = habit_notion_columns(['properties' => ['Habit' => ['type' => 'title'], 'When' => ['type' => 'date'], 'Due Date' => ['type' => 'date'], 'Date' => ['type' => 'date'], 'Tick' => ['type' => 'checkbox'], 'Where' => ['type' => 'select'], 'Tipe' => ['type' => 'select']]]);
check($columns === ['title' => 'Habit', 'date' => 'Due Date', 'done' => 'Tick', 'tag' => 'Tipe'], 'title by type, "Due Date" preferred over other dates, any checkbox when "Done" is absent, the "Tipe" select as the tag');
$plainColumns = habit_notion_columns(['properties' => ['Name' => ['type' => 'title'], 'Where' => ['type' => 'select']]]);
check($plainColumns['date'] === null && $plainColumns['done'] === null && $plainColumns['tag'] === null, 'a database with only a title still works, and an unrelated select is not the tag');
try { habit_notion_columns(['properties' => ['Done' => ['type' => 'checkbox']]]); check(false, 'a database without a title is rejected'); }
catch (ApiException $error) { check($error->getCode() >= 0 && str_contains($error->getMessage(), 'title'), 'a database without a title is rejected'); }

// ── day one (a Monday): a task for every habit that is due ───────────────────
$addHabit($db, 1, 'Meditate');
$addHabit($db, 2, 'Read', '2026-01-01', 'weekly', '1,3,5');
$addHabit($db, 3, 'Water', '2026-10-31', 'every', '', 2);
$addHabit($db, 4, 'Run', '2026-01-01', 'weekly', '2,4');     // Tuesday and Thursday: not today
$plan = habit_notion_plan($db, $monday);
check($plan['create'] === ['Meditate' => 1, 'Read' => 1, 'Water' => 1] && $plan['update'] === [] && $plan['trash'] === 0, "the plan lists the habits that are due today and leaves out Run");
check($notion->requests === 0 && (int) $db->query('SELECT COUNT(*) FROM habit_notion_pages')->fetchColumn() === 0, 'planning makes no request and writes no row');
$log($db, 1, $monday, true);
$report = $sync($monday);
check($report['created'] === 3 && $report['updated'] === 0 && $report['failed'] === [], 'the first run creates the three tasks that are due');
check($notion->live() === ['Meditate', 'Read', 'Water'] && $find($notion, 'Run', $monday) === null, 'Notion holds a task per due habit and none for Run');
$meditate = $find($notion, 'Meditate', $monday);
check($meditate['properties']['Due Date']['date']['start'] === $monday && $meditate['properties']['Done']['checkbox'] === true && $meditate['properties']['Tipe']['select']['name'] === HABIT_NOTION_TAG, 'a task carries its day as the due date, the check-in state and the Habit tipe');

// ── running again changes nothing ───────────────────────────────────────────
$before = $notion->requests;
$report = $sync($monday);
check($report['created'] === 0 && $report['updated'] === 0 && $report['pulled'] === 0 && count($notion->pages) === 3, 'a second run creates and writes nothing');
check($notion->requests - $before === 2, 'it costs one schema read and one question to Notion');

// ── a tick in LifeOS reaches the task; a tick in Notion reaches the habit ────
$log($db, 2, $monday, true);
$before = $notion->requests;
$report = $sync($monday);
check($report['updated'] === 1 && $find($notion, 'Read', $monday)['properties']['Done']['checkbox'] === true && $notion->requests - $before === 3, 'checking a habit in ticks its task and costs one write');
$notion->pages[$pageOf($db, 3, $monday)]['properties']['Done']['checkbox'] = true;
$before = $notion->requests;
$report = $sync($monday);
check($report['pulled'] === 1 && $report['updated'] === 0 && $logged($db, 3, $monday) && $notion->requests - $before === 2, 'ticking the task in Notion checks the habit in, with nothing written back');
check($sync($monday)['pulled'] === 0, 'and it does not bounce back and forth');
$notion->pages[$pageOf($db, 1, $monday)]['properties']['Done']['checkbox'] = false;
$report = $sync($monday);
check($report['pulled'] === 1 && !$logged($db, 1, $monday), 'unticking the task in Notion checks the habit out');
$log($db, 1, $monday, true);
$notion->pages[$pageOf($db, 1, $monday)]['properties']['Done']['checkbox'] = false;
$report = $sync($monday);
check($logged($db, 1, $monday) && $find($notion, 'Meditate', $monday)['properties']['Done']['checkbox'] === true, 'when both sides moved since the last sync, LifeOS wins');

// ── ticks made in the app reach LifeOS at once ───────────────────────────────
$water = $pageOf($db, 3, $monday);
$notion->pages[$water]['properties']['Done']['checkbox'] = false;     // what the Task page does first
habit_notion_task_changed($db, $water, false);
check(!$logged($db, 3, $monday) && $spawned === 0, 'unticking a habit task in the Task page checks the habit out, without starting anything');
habit_notion_task_changed($db, $water, false);
check(!$logged($db, 3, $monday), 'telling it the same thing twice changes nothing');
habit_notion_task_changed($db, 'someone-elses-task', true);
check((int) $db->query('SELECT COUNT(*) FROM habit_logs')->fetchColumn() === 2, 'a task that is not a habit task is ignored');
$spawned = 0;
habit_notion_checkin_changed($db, 3, $monday, true);
check($spawned === 1, 'checking a habit in while its task shows it undone starts a background sync');
habit_notion_checkin_changed($db, 3, $monday, false);
habit_notion_checkin_changed($db, 4, $monday, true);
check($spawned === 1, 'but not when the task already shows it, or when the habit has no task');
$GLOBALS['habit_notion_applying'] = true;
habit_notion_checkin_changed($db, 3, $monday, true);
unset($GLOBALS['habit_notion_applying']);
check($spawned === 1, 'and not for a check-in that came from Notion itself');

// ── a renamed habit renames its task ─────────────────────────────────────────
$db->exec("UPDATE habits SET name = 'Read 20 pages' WHERE id = 2");
$report = $sync($monday);
check($report['updated'] === 1 && $notion->live() === ['Meditate', 'Read 20 pages', 'Water'], 'a renamed habit renames its task for today');

// ── the next day: only what is due, and yesterday can still be corrected ─────
$tuesday = '2026-11-03';
$report = $sync($tuesday);
check($report['created'] === 2 && $find($notion, 'Run', $tuesday) !== null && $find($notion, 'Meditate', $tuesday) !== null && $find($notion, 'Read 20 pages', $tuesday) === null, 'on Tuesday Meditate and Run are due, Read and Water are not');
$log($db, 1, $monday, false);
$report = $sync($tuesday);
check($report['updated'] === 1 && $find($notion, 'Meditate', $monday)['properties']['Done']['checkbox'] === false, "unchecking yesterday in LifeOS unticks yesterday's task too");

// ── changing the schedule takes today's untouched task back ──────────────────
$db->exec("UPDATE habits SET repeat_kind = 'weekly', repeat_days = '1' WHERE id = 1");
$report = $sync($tuesday);
check($find($notion, 'Meditate', $tuesday) === null && $find($notion, 'Meditate', $monday) !== null && $pageOf($db, 1, $tuesday) === '', "a habit that is no longer due today loses today's unticked task and keeps yesterday's");
$log($db, 4, $tuesday, true);
$db->exec("UPDATE habits SET repeat_days = '4' WHERE id = 4");
$sync($tuesday);
check($find($notion, 'Run', $tuesday) !== null, 'a task that was already ticked stays even when the schedule moves on');

// ── a task someone deleted is not made again ─────────────────────────────────
$wednesday = '2026-11-04';
$sync($wednesday);
check($find($notion, 'Read 20 pages', $wednesday) !== null && $find($notion, 'Water', $wednesday) !== null && $find($notion, 'Meditate', $wednesday) === null, 'on Wednesday Read and Water (every second day) are due, Meditate (Mondays) is not');
$readWednesday = $pageOf($db, 2, $wednesday);
$notion->pages[$readWednesday]['trashed'] = true;       // deleted in Notion itself
$report = $sync($wednesday);
check($report['created'] === 0 && $find($notion, 'Read 20 pages', $wednesday) === null && $pagesFor($db, 2)[count($pagesFor($db, 2)) - 1]['log_date'] === $wednesday, 'a task deleted in Notion is not created again that day');
$waterWednesday = $pageOf($db, 3, $wednesday);
habit_notion_task_deleted($db, $waterWednesday);
$notion->pages[$waterWednesday]['trashed'] = true;
$report = $sync($wednesday);
check($report['created'] === 0 && $find($notion, 'Water', $wednesday) === null, 'a task deleted in the Task page is not created again that day either');
check($sync('2026-11-05')['created'] >= 1, 'it is made again the next day');

// ── a task Notion's answer lagged on is left alone ───────────────────────────
$thursday = '2026-11-05';
$runThursday = $pageOf($db, 4, $thursday);
$notion->hidden = [$runThursday];
$before = count($notion->pages);
$report = $sync($thursday);
check($report['created'] === 0 && count($notion->pages) === $before && $pagesFor($db, 4)[count($pagesFor($db, 4)) - 1]['status'] === 'synced', "a task missing from the answer but alive is neither recreated nor given up");
$notion->hidden = [];

// ── a task that lives in another database is replaced ────────────────────────
$db->exec("INSERT INTO habits (id, name, created_at) VALUES (5, 'Floss', '2026-01-01')");
$notion->pages['old-db-page'] = ['properties' => ['Name' => ['title' => [['text' => ['content' => 'Floss']]]]], 'trashed' => false, 'parent' => 'habit-database'];
$db->exec("INSERT INTO habit_notion_pages (habit_id, log_date, page_id, status, created_at, synced_title) VALUES (5, '$thursday', 'old-db-page', 'synced', 1, 'Floss')");
$report = $sync($thursday);
check($report['created'] === 1 && $find($notion, 'Floss', $thursday) !== null && $pageOf($db, 5, $thursday) !== 'old-db-page', 'a row pointing at a page in some other database is replaced by a task in this one');

// ── deleting a habit: every task goes, earlier days too ──────────────────────
$tasks = (int) $db->query('SELECT COUNT(*) FROM habit_notion_pages WHERE habit_id = 2')->fetchColumn();
$db->exec('DELETE FROM habits WHERE id = 2');
check(habit_notion_forget($db, 2, $client, $thursday, $noPause) === $tasks && $tasks >= 2, 'deleting a habit trashes all of its tasks');
check($find($notion, 'Read 20 pages', $monday) === null && $find($notion, 'Read 20 pages', $wednesday) === null && $pagesFor($db, 2) === [], 'earlier and later tasks are all in the trash and nothing is remembered');
$pageCount = count($notion->pages);
$report = $sync($thursday);
check(count($notion->pages) === $pageCount && $report['created'] === 0, 'the deleted habit gets no new task');

// ── Notion unreachable while deleting: the tasks wait and the job finishes them ─
foreach ([1, 2, 3] as $n) {
    $day = (new DateTimeImmutable($thursday))->modify('+' . $n . ' days')->format('Y-m-d');
    $notion->pages["q$n"] = ['properties' => ['Name' => ['title' => [['text' => ['content' => 'Queued']]]]], 'trashed' => false, 'parent' => 'ds1'];
    $db->exec("INSERT INTO habit_notion_pages (habit_id, log_date, page_id, status, created_at) VALUES (40, '$day', 'q$n', 'synced', 1)");
}
$notion->down = true;
check(habit_notion_forget($db, 40, $client, $thursday, $noPause) === 0 && count($pagesFor($db, 40)) === 3, 'nothing is trashed while Notion is down and the rows stay queued');
check($sync($thursday)['failed'] !== [] && count($pagesFor($db, 40)) === 3, 'a failed run reports it and keeps them');
$notion->down = false;
$notion->failWrites = true;
$before = $notion->requests;
$report = $sync($thursday);
check($notion->requests - $before === 1 + HABIT_NOTION_STOP_AFTER && str_contains(implode(' ', $report['failed']), 'stopped early'), 'when Notion keeps refusing, a run gives up after a few calls');
$notion->failWrites = false;
$report = $sync($thursday);
check($report['trashed'] === 3 && $pagesFor($db, 40) === [] && $notion->pages['q1']['trashed'] === true, 'the next run trashes them');

// ── no client at all (Notion not connected when the habit was deleted) ───────
$notion->pages['n1'] = ['properties' => ['Name' => ['title' => [['text' => ['content' => 'Queued']]]]], 'trashed' => false, 'parent' => 'ds1'];
$db->exec("INSERT INTO habit_notion_pages (habit_id, log_date, page_id, status, created_at) VALUES (41, '$thursday', 'n1', 'synced', 1)");
check(habit_notion_forget($db, 41, null, $thursday) === 0 && $pagesFor($db, 41)[0]['status'] === 'trash', 'without a client the rows are only queued');
$sync($thursday);
check($notion->pages['n1']['trashed'] === true, 'a later run trashes them');

// ── archiving only removes the days that have not happened yet ───────────────
$db->exec("INSERT INTO habits (id, name, created_at) VALUES (6, 'Journal', '2026-01-01')");
$sync($thursday);
$friday = '2026-11-06';
$sync($friday);
$db->exec('UPDATE habits SET archived = 1 WHERE id = 6');
check(habit_notion_plan($db, $friday)['trash'] === 1, 'planning sees the archived habit having a task today');
$sync($friday);
check(array_column($pagesFor($db, 6), 'log_date') === [$thursday] && $find($notion, 'Journal', $thursday) !== null && $find($notion, 'Journal', $friday) === null, 'the days already lived stay as history; today is trashed');

// ── claims: an overlapping run, and one that died half way ───────────────────
$db->exec("INSERT INTO habits (id, name, created_at) VALUES (7, 'Walk', '2026-01-01')");
$db->exec("INSERT INTO habit_notion_pages (habit_id, log_date, page_id, status, created_at) VALUES (7, '$friday', '', 'synced', " . time() . ')');
$report = $sync($friday);
check($report['created'] === 0 && $pagesFor($db, 7)[0]['page_id'] === '', 'a fresh claim means another run is on it: skipped');
$db->exec('UPDATE habit_notion_pages SET created_at = ' . (time() - HABIT_NOTION_CLAIM_SECONDS - 5) . ' WHERE habit_id = 7');
$report = $sync($friday);
check($report['created'] === 1 && $pagesFor($db, 7)[0]['page_id'] !== '', 'an abandoned claim is taken over');
check(habit_notion_claim($db, 7, $friday) === false, 'a day that already has a task cannot be claimed again');

// ── a Notion outage during creation leaves nothing half-made ─────────────────
$saturday = '2026-11-07';
foreach ([8, 9, 10] as $n) $db->exec("INSERT INTO habits (id, name, created_at) VALUES ($n, 'Daily $n', '2026-01-01')");
$notion->failCreates = true;
$report = $sync($saturday);
check($report['failed'] !== [] && $pagesFor($db, 8) === [] && $pagesFor($db, 9) === [], 'failed creates release their claims');
check(str_contains(implode(' ', $report['failed']), 'stopped early'), 'and the run stops after a few refusals');
$notion->failCreates = false;
$report = $sync($saturday);
check($pagesFor($db, 8)[0]['page_id'] !== '' && $pagesFor($db, 10)[0]['page_id'] !== '', 'the next run creates them');

// ── other databases, other accounts, old rows ────────────────────────────────
$plain = new FakeNotion();
$plain->schema = ['Habit' => ['type' => 'title']];
$plainClient = new NotionClient('test-token', NOTION_DEFAULT_VERSION, [$plain, 'http']);
$GLOBALS['life_os_request_user_id'] = 2;
$addHabit($db, 20, 'Pray', '2026-01-01', 'daily', '', 1, 2);
$report = habit_notion_sync($db, $plainClient, 'ds2', $saturday, $noPause);
$page = array_values($plain->pages)[0] ?? null;
check($report['created'] === 1 && $page !== null && array_keys($page['properties']) === ['Habit'], 'a database with only a title still gets tasks (no date, checkbox or tipe sent)');
$report = habit_notion_sync($db, $plainClient, 'ds2', $saturday, $noPause);
check($report['created'] === 0 && count($plain->pages) === 1, 'and a second run does not duplicate them');
check(array_keys(habit_notion_rows($db, $saturday, $saturday)) === ['20|' . $saturday], "an account sees only its own habits' rows");
$GLOBALS['life_os_request_user_id'] = 1;
check(!isset(habit_notion_rows($db, $saturday, $saturday)['20|' . $saturday]), "the first account does not see the second account's rows");
$broken = new FakeNotion();
$broken->schema = ['Done' => ['type' => 'checkbox']];
$report = habit_notion_sync($db, new NotionClient('test-token', NOTION_DEFAULT_VERSION, [$broken, 'http']), 'ds3', $saturday, $noPause);
check($report['created'] === 0 && count($report['failed']) === 1 && $broken->pages === [], 'a database without a title is reported, not written to');
$db->exec("INSERT INTO habit_notion_pages (habit_id, log_date, page_id, status, created_at) VALUES (1, '2025-01-01', 'ancient', 'synced', 1), (1, '2026-09-01', 'september', 'synced', 1)");
$sync($saturday);
$dates = array_column($pagesFor($db, 1), 'log_date');
check(!in_array('2025-01-01', $dates, true) && in_array('2026-09-01', $dates, true), 'rows older than about a year are pruned, a few weeks old ones are kept');

// ── more tasks than one answer holds ─────────────────────────────────────────
$notion->queryPageSize = 2;
$before = $notion->requests;
$report = $sync($saturday);
check($report['created'] === 0 && $report['updated'] === 0 && $notion->requests - $before > 2, "Notion's answer is read page by page until it ends");
$notion->queryPageSize = 100;

// ── the task database is the Task page's own, unless one is pinned ───────────
$search = static function (array $results): NotionClient {
    return new NotionClient('test-token', NOTION_DEFAULT_VERSION, static fn () => ['status' => 200, 'body' => json_encode(['results' => $results])]);
};
$source = static fn (string $id, string $title): array => ['object' => 'data_source', 'id' => $id, 'title' => [['plain_text' => $title]]];
$GLOBALS['life_os_request_user_id'] = 31;
check(habit_notion_data_source($search([$source('task-ds', 'Task Database'), $source('notes-ds', 'Notes Database')])) === 'task-ds', 'habit tasks go to the Task Database');
putenv('LIFEOS_NOTION_HABITS_DS=0123456789abcdef0123456789abcdef');
$GLOBALS['life_os_request_user_id'] = 32;
check(habit_notion_data_source($search([$source('task-ds', 'Task Database')])) === '0123456789abcdef0123456789abcdef', 'a pinned data source wins');
putenv('LIFEOS_NOTION_HABITS_DS');
$GLOBALS['life_os_request_user_id'] = 1;

// ── the delete hook ──────────────────────────────────────────────────────────
$seed = static function (PDO $db, FakeNotion $n, int $habit, string $firstDay, int $days, string $prefix): void {
    for ($i = 0; $i < $days; $i++) {
        $day = (new DateTimeImmutable($firstDay))->modify("+$i days")->format('Y-m-d');
        $n->pages["$prefix$i"] = ['properties' => ['Name' => ['title' => [['text' => ['content' => "Habit $habit"]]]], 'Due Date' => ['date' => ['start' => $day]]], 'trashed' => false, 'parent' => 'ds1'];
        $db->exec("INSERT INTO habit_notion_pages (habit_id, log_date, page_id, status, created_at) VALUES ($habit, '$day', '$prefix$i', 'synced', 1)");
    }
};
// Notion not connected: the rows are only queued, the delete itself never fails.
$seed($db, $notion, 50, '2026-12-20', 1, 'p50-');
habit_notion_after_delete($db, 50);
check($pagesFor($db, 50)[0]['status'] === 'trash', 'with no Notion token the hook queues the row instead of failing the delete');

// Connected: the rows are queued and a background job trashes them; the request itself makes no Notion call.
$seed($db, $notion, 51, '2026-12-21', 3, 'p51-');
$started = 0;
$requests = $notion->requests;
habit_notion_after_delete($db, 51, function () use (&$started): bool { $started++; return true; }, fn () => $client);
check($started === 1 && $notion->requests === $requests, 'the hook starts the background job and does not call Notion itself');
check(count(array_filter($pagesFor($db, 51), fn ($row) => $row['status'] === 'trash')) === 3, 'every task of the deleted habit is queued');

// The background job cannot start: the request trashes a few and the hourly job the rest.
$seed($db, $notion, 52, '2026-01-01', 8, 'p52-');
habit_notion_after_delete($db, 52, fn (): bool => false, fn () => $client);
check(count($pagesFor($db, 52)) === 8 - HABIT_NOTION_INLINE_TRASH, 'when the job cannot start, the request trashes only a handful of pages');
$queued = count(habit_notion_trash_queue($db, $saturday));
$report = habit_notion_trash($db, $client, $saturday, $noPause);
check($report['trashed'] === $queued && $queued >= 7 && habit_notion_trash_queue($db, $saturday) === [] && $pagesFor($db, 52) === [] && $pagesFor($db, 51) === [], '--trash-only empties the queue and nothing else');
check($notion->pages['p51-0']['trashed'] === true && $notion->pages['p52-7']['trashed'] === true, 'the queued pages are in the Notion trash');

// The delete hook costs nothing for an account that never synced.
$requests = $notion->requests;
habit_notion_after_delete($db, 999);
check($notion->requests === $requests, 'deleting a habit that was never in Notion makes no request');

echo "Habit Notion sync: $checks checks passed\n";
