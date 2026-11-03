<?php

declare(strict_types=1);

require_once __DIR__ . '/state_store.php';
require_once __DIR__ . '/notepad_notion.php';

/**
 * "Notes utama": one pinned list in the Notepad that points at Notion notes.
 *
 * The list is filled from the assistant ("tambahkan Project plan ke Notes utama") and
 * lives in the user's state, not in Notion, so the notes database keeps only real notes.
 * Each entry is a pointer: the note's id, a cached title for when the note cannot be
 * found, a `special` flag that moves it to the top, and when it was added.
 */
const NOTEPAD_MAIN_KEY = 'notepad_main_v1';
const NOTEPAD_MAIN_LIMIT = 200;
const NOTEPAD_MAIN_TITLE_MAX = 200;

/** Notion ids compare without dashes and in lower case. */
function notepad_main_key(string $id): string
{
    return strtolower(str_replace('-', '', $id));
}

function notepad_main_id(mixed $value): string
{
    $id = notepad_main_key(api_text($value, 'id', 64, true));
    if (!preg_match('/^[0-9a-f]{32}$/', $id)) throw new ApiException(422, 'validation_error', 'id must be a Notion page id.');
    return $id;
}

/**
 * The list, special entries first, then the most recently added.
 *
 * @return list<array{id:string, title:string, special:bool, addedAt:string}>
 */
function notepad_main_items(PDO $db): array
{
    $document = (new StateStore($db))->get(NOTEPAD_MAIN_KEY, ['items' => []]);
    $items = array_values(array_filter($document['items'] ?? [], 'is_array'));
    usort($items, static function (array $a, array $b): int {
        if (($a['special'] ?? false) !== ($b['special'] ?? false)) return ($a['special'] ?? false) ? -1 : 1;
        return strcmp((string) ($b['addedAt'] ?? ''), (string) ($a['addedAt'] ?? ''));
    });
    return $items;
}

/** Runs $mutator on the stored list (by reference) and saves it with the revision check. */
function notepad_main_mutate(PDO $db, callable $mutator): mixed
{
    return (new StateStore($db))->mutate([NOTEPAD_MAIN_KEY => ['items' => []]], function (array &$documents) use ($mutator) {
        if (!isset($documents[NOTEPAD_MAIN_KEY]['items']) || !is_array($documents[NOTEPAD_MAIN_KEY]['items'])) {
            $documents[NOTEPAD_MAIN_KEY]['items'] = [];
        }
        return $mutator($documents[NOTEPAD_MAIN_KEY]['items']);
    });
}

/** Adds a note to the list, or returns the entry that is already there. */
function notepad_main_add(PDO $db, string $id, string $title): array
{
    $id = notepad_main_id($id);
    $title = mb_substr(trim($title) !== '' ? trim($title) : 'Untitled', 0, NOTEPAD_MAIN_TITLE_MAX);
    return notepad_main_mutate($db, function (array &$items) use ($id, $title): array {
        foreach ($items as $item) {
            if (($item['id'] ?? '') === $id) return $item;
        }
        if (count($items) >= NOTEPAD_MAIN_LIMIT) {
            throw new ApiException(422, 'validation_error', 'Notes utama is full. Remove an entry first.');
        }
        $entry = ['id' => $id, 'title' => $title, 'special' => false, 'addedAt' => gmdate('c')];
        $items[] = $entry;
        return $entry;
    });
}

/** Takes a note off the list. The note itself is untouched. */
function notepad_main_remove(PDO $db, string $id): bool
{
    $id = notepad_main_id($id);
    return notepad_main_mutate($db, function (array &$items) use ($id): bool {
        $before = count($items);
        $items = array_values(array_filter($items, static fn ($item) => ($item['id'] ?? '') !== $id));
        return count($items) !== $before;
    });
}

/** Marks or unmarks a note as special. Returns the entry, or null when it is not on the list. */
function notepad_main_set_special(PDO $db, string $id, bool $special): ?array
{
    $id = notepad_main_id($id);
    return notepad_main_mutate($db, function (array &$items) use ($id, $special): ?array {
        foreach ($items as $index => $item) {
            if (($item['id'] ?? '') === $id) {
                $items[$index]['special'] = $special;
                return $items[$index];
            }
        }
        return null;
    });
}

/**
 * Notes in the Notes database whose title matches $query. Notion search covers the whole
 * workspace, so results are kept to pages whose parent is that data source.
 *
 * @return list<array{id:string, title:string}>
 */
function notepad_main_search(NotionClient $client, string $dataSourceId, string $query): array
{
    $found = [];
    foreach ($client->search($query, 'page', 100) as $page) {
        if (notepad_main_key((string) ($page['parent']['data_source_id'] ?? '')) !== notepad_main_key($dataSourceId)) continue;
        $row = notepad_notion_row($page);
        if ($row['id'] !== '') $found[] = ['id' => $row['id'], 'title' => $row['title']];
    }
    return $found;
}

/**
 * Which entry a title refers to. An exact match (ignoring case) wins over a partial one.
 * Several equally good matches are returned, not guessed: the assistant asks the user.
 *
 * @param list<array{id:string, title:string}> $entries
 * @return array{status:string, matches:list<array{id:string, title:string}>}
 */
function notepad_main_pick(array $entries, string $query): array
{
    $needle = mb_strtolower(trim($query));
    $exact = array_values(array_filter($entries, static fn ($entry) => mb_strtolower(trim($entry['title'])) === $needle));
    $partial = $needle === '' ? [] : array_values(array_filter($entries, static fn ($entry) => str_contains(mb_strtolower($entry['title']), $needle)));
    $matches = $exact !== [] ? $exact : $partial;
    if ($matches === []) return ['status' => 'not_found', 'matches' => []];
    if (count($matches) > 1) {
        return ['status' => 'ambiguous', 'matches' => array_slice(array_map(static fn ($entry) => ['id' => $entry['id'], 'title' => $entry['title']], $matches), 0, 10)];
    }
    return ['status' => 'found', 'matches' => [['id' => $matches[0]['id'], 'title' => $matches[0]['title']]]];
}

/** A title that did not resolve to one note, with the sentence the assistant should act on. */
function notepad_main_unresolved(array $picked, string $where): array
{
    $picked['message'] = match ($picked['status']) {
        'ambiguous' => 'Several notes match. Ask the user which one, then call again with its note_id.',
        'not_found' => "No note with that title in $where. Ask the user for the exact title.",
        default => "No note with that title in $where.",
    };
    return $picked;
}

/**
 * The assistant's tool for Notes utama. Actions: list, add, remove, special. Each takes
 * a note by `note_id` or by `title`. Title matches are resolved against Notion (add) or
 * the list (remove, special), and an ambiguous or missing title is reported, not guessed.
 *
 * @param callable(): NotionClient $notion built only when a Notion lookup is needed
 * @return array<string,mixed>
 */
function notepad_main_tool(array $input, PDO $db, callable $notion): array
{
    $action = $input['action'] ?? null;
    if ($action === 'list') return ['items' => notepad_main_items($db)];
    if (!in_array($action, ['add', 'remove', 'special'], true)) {
        throw new ApiException(422, 'validation_error', 'action must be list, add, remove or special.');
    }
    $special = $input['special'] ?? true;
    if ($action === 'special' && !is_bool($special)) throw new ApiException(422, 'validation_error', 'special must be true or false.');

    if ($action === 'add') {
        if (isset($input['note_id'])) {
            $client = $notion();
            $id = notepad_main_id($input['note_id']);
            $page = $client->page($id);
            $source = notion_app_data_source_id($client, 'notes');
            if (notepad_main_key((string) ($page['parent']['data_source_id'] ?? '')) !== notepad_main_key($source)) {
                throw new ApiException(422, 'validation_error', 'That Notion page is not in the Notes database.');
            }
            $row = notepad_notion_row($page);
            return ['status' => 'added', 'item' => notepad_main_add($db, $id, $row['title'])];
        }
        $title = api_text($input['title'] ?? null, 'title', 200, true);
        $client = $notion();
        $picked = notepad_main_pick(notepad_main_search($client, notion_app_data_source_id($client, 'notes'), $title), $title);
        if ($picked['status'] !== 'found') return notepad_main_unresolved($picked, 'Notes database');
        return ['status' => 'added', 'item' => notepad_main_add($db, $picked['matches'][0]['id'], $picked['matches'][0]['title'])];
    }

    // remove and special work on what is already in the list.
    $entries = array_map(static fn ($item) => ['id' => (string) $item['id'], 'title' => (string) $item['title']], notepad_main_items($db));
    if (isset($input['note_id'])) {
        $id = notepad_main_id($input['note_id']);
        $matches = array_values(array_filter($entries, static fn ($entry) => $entry['id'] === $id));
        if ($matches === []) return notepad_main_unresolved(['status' => 'not_found', 'matches' => []], 'Notes utama');
        $picked = ['status' => 'found', 'matches' => $matches];
    } else {
        $picked = notepad_main_pick($entries, api_text($input['title'] ?? null, 'title', 200, true));
        if ($picked['status'] !== 'found') return notepad_main_unresolved($picked, 'Notes utama');
    }
    $id = $picked['matches'][0]['id'];
    if ($action === 'remove') {
        notepad_main_remove($db, $id);
        return ['status' => 'removed', 'id' => $id];
    }
    return ['status' => 'updated', 'item' => notepad_main_set_special($db, $id, $special)];
}
