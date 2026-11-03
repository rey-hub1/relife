<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/lib/notepad_main.php';

function check(bool $condition, string $message): void
{
    if ($condition) return;
    fwrite(STDERR, "FAIL: $message\n");
    exit(1);
}

$notesSource = '5a1b2c3d4e5f4789a0b1c2d3e4f50001';
putenv("LIFEOS_NOTION_NOTES_DS=$notesSource");

$db = new PDO('sqlite::memory:', null, null, [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]);
$db->exec('CREATE TABLE app_state (user_id INTEGER NOT NULL DEFAULT 1, state_key TEXT NOT NULL, state_value TEXT NOT NULL, PRIMARY KEY (user_id, state_key))');

// Notion stand-in: a workspace with three pages, two of them in the Notes database.
final class FakeWorkspace
{
    /** @var array<string, array<string,mixed>> */
    public array $pages = [];
    public function __construct(private string $notesSource) {}

    public function add(string $id, string $title, string $parent): void
    {
        $this->pages[$id] = [
            'object' => 'page', 'id' => $id,
            'parent' => ['type' => 'data_source_id', 'data_source_id' => $parent],
            'properties' => ['Name' => ['type' => 'title', 'title' => [['plain_text' => $title]]]],
        ];
    }

    public function http(string $method, string $url, array $headers, ?string $body): array
    {
        $path = (string) parse_url($url, PHP_URL_PATH);
        $data = $body === null ? [] : (json_decode($body, true) ?? []);
        if ($method === 'POST' && str_ends_with($path, '/search')) {
            $query = mb_strtolower((string) ($data['query'] ?? ''));
            $results = [];
            foreach ($this->pages as $page) {
                if ($query === '' || str_contains(mb_strtolower(notepad_notion_row($page)['title']), $query)) $results[] = $page;
            }
            return ['status' => 200, 'body' => json_encode(['object' => 'list', 'results' => $results])];
        }
        if ($method === 'GET' && preg_match('#/pages/([^/]+)$#', $path, $m) && isset($this->pages[$m[1]])) {
            return ['status' => 200, 'body' => json_encode($this->pages[$m[1]])];
        }
        return ['status' => 404, 'body' => json_encode(['message' => "unhandled $method $path"])];
    }
}

$workspace = new FakeWorkspace($notesSource);
$workspace->add('11111111111141118111111111111111', 'Project plan', $notesSource);
$workspace->add('22222222222242228222222222222222', 'Project plan archive', $notesSource);
$workspace->add('33333333333343338333333333333333', 'Grocery list', '6b1b2c3d4e5f4789a0b1c2d3e4f50002');
$client = new NotionClient('test-token', NOTION_DEFAULT_VERSION, [$workspace, 'http']);
$notion = fn () => $client;

// 1. The list: ids normalise, duplicates are not added twice, special entries sort first.
$first = notepad_main_add($db, '11111111-1111-4111-8111-111111111111', 'Project plan');
check($first['id'] === '11111111111141118111111111111111', 'dashed ids are stored without dashes');
$again = notepad_main_add($db, '11111111111141118111111111111111', 'Renamed elsewhere');
check($again['title'] === 'Project plan' && count(notepad_main_items($db)) === 1, 'adding the same note twice keeps one entry');
notepad_main_add($db, '33333333333343338333333333333333', 'Grocery list');
check(notepad_main_set_special($db, '33333333333343338333333333333333', true) !== null, 'a listed note can be marked special');
$items = notepad_main_items($db);
check($items[0]['id'] === '33333333333343338333333333333333' && $items[0]['special'] === true, 'special entries sort to the top');
check(notepad_main_set_special($db, '99999999999999999999999999999999', true) === null, 'marking a note that is not listed returns null');
check(notepad_main_remove($db, '99999999999999999999999999999999') === false, 'removing a note that is not listed reports false');
check(notepad_main_remove($db, '33333333333343338333333333333333') === true && count(notepad_main_items($db)) === 1, 'remove takes one entry off the list');

// 2. Title matching: exact beats partial, several equal matches are not guessed.
$entries = [['id' => 'a', 'title' => 'Project plan'], ['id' => 'b', 'title' => 'Project plan archive']];
check(notepad_main_pick($entries, 'project PLAN')['matches'][0]['id'] === 'a', 'an exact title wins, ignoring case');
check(notepad_main_pick($entries, 'archive')['matches'][0]['id'] === 'b', 'a partial title finds the note');
check(notepad_main_pick($entries, 'project')['status'] === 'ambiguous', 'a title matching several notes is ambiguous');
check(notepad_main_pick($entries, 'nothing')['status'] === 'not_found', 'an unknown title is not found');

// 3. The assistant tool: add by title and id, ambiguity, notes outside the database, and list/special/remove.
$tool = fn (array $input) => notepad_main_tool($input, $db, $notion);
check(($tool(['action' => 'add', 'title' => 'Project plan'])['status'] ?? '') === 'added', 'add by title finds the note in the Notes database');
$ambiguous = $tool(['action' => 'add', 'title' => 'project']);
check($ambiguous['status'] === 'ambiguous' && count($ambiguous['matches']) === 2, 'add reports the candidates instead of guessing');
check(($tool(['action' => 'add', 'title' => 'Grocery'])['status'] ?? '') === 'not_found', 'a note outside the Notes database is not found by title');
try {
    $tool(['action' => 'add', 'note_id' => '33333333-3333-4333-8333-333333333333']);
    check(false, 'adding a page from outside the Notes database by id should be refused');
} catch (ApiException $error) {
    check($error->status === 422, 'a page outside the Notes database is refused by id');
}
check(($tool(['action' => 'add', 'note_id' => '22222222-2222-4222-8222-222222222222'])['status'] ?? '') === 'added', 'add by id takes a page from the Notes database');
$listed = $tool(['action' => 'list'])['items'];
check(count($listed) === 2, 'list returns every entry');
$marked = $tool(['action' => 'special', 'title' => 'archive']);
check($marked['status'] === 'updated' && $marked['item']['special'] === true, 'special marks an entry found by title');
check(notepad_main_items($db)[0]['id'] === '22222222222242228222222222222222', 'the marked entry moves to the top');
check($tool(['action' => 'special', 'title' => 'project'])['status'] === 'ambiguous', 'special asks when a title matches several entries');
check(($tool(['action' => 'remove', 'title' => 'Project plan archive'])['status'] ?? '') === 'removed', 'remove takes an entry off by title');
check(count(notepad_main_items($db)) === 1, 'one entry is left after remove');
check($tool(['action' => 'remove', 'note_id' => '11111111111141118111111111111111'])['status'] === 'removed', 'remove takes an entry off by id');
check(notepad_main_items($db) === [], 'the list is empty after removing everything');

try {
    $tool(['action' => 'delete']);
    check(false, 'unknown actions should be refused');
} catch (ApiException $error) {
    check($error->status === 422, 'unknown actions are a 422');
}

echo "Notes utama checks passed.\n";
