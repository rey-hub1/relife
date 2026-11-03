<?php

declare(strict_types=1);

require_once __DIR__ . '/notion_app.php';
require_once __DIR__ . '/api_response.php';

/**
 * The Notepad's view of the user's Notion "Notes Database": a list of pages, and one
 * page open for editing. A page body is Markdown-flavoured text with one line per block:
 *
 *   # / ## / ###          heading_1 / heading_2 / heading_3
 *   - text / * text       bulleted_list_item
 *   1. text               numbered_list_item
 *   - [ ] text / - [x]    to_do (checked or not)
 *   > text                quote
 *   ---                   divider
 *   **bold** *italic* ~~strike~~ `code` [text](url)   Notion annotations and links
 *   (empty line)          an empty paragraph
 *
 * Saves are diffed against the page's blocks (notepad_notion_plan_sync), so one edited
 * line costs one request. Blocks the Notepad does not model (images, tables, toggles,
 * sub-pages, databases) are never touched; `hidden` counts them, because they are not
 * part of the text the editor shows.
 *
 * Every Notion failure surfaces as an ApiException, which the frontend reads as
 * payload.error.message.
 */

const NOTEPAD_NOTION_TITLE_MAX = 200;
const NOTEPAD_NOTION_TITLE_INPUT_MAX = 2000;
const NOTEPAD_NOTION_SELECT_MAX = 100;
const NOTEPAD_NOTION_BODY_MAX = 20000;
const NOTEPAD_NOTION_BLOCKS_PER_CALL = 100;
const NOTEPAD_NOTION_PAGE_SIZE = 100;
/** Most blocks the Notepad reads or writes on one page; larger pages are refused, not truncated. */
const NOTEPAD_NOTION_SYNC_LIMIT = 1000;
/** Notion caps one rich-text content at 2000 characters. */
const NOTEPAD_NOTION_SPAN_MAX = 1900;
const NOTEPAD_NOTION_TEXT_TYPES = [
    'paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item',
    'numbered_list_item', 'to_do', 'quote', 'divider',
];

/**
 * Nothing but the notes source: resolving the tasks database here would make the
 * Notepad depend on a data source it never uses.
 *
 * @return array{client:NotionClient, dataSourceId:string}
 */
function notepad_notion_source(PDO $db): array
{
    $client = notion_app_client($db);
    return ['client' => $client, 'dataSourceId' => notion_app_data_source_id($client, 'notes')];
}

/** Notion failures become API failures; the client has already stripped the token. */
function notepad_notion_guard(callable $action): mixed
{
    try {
        return $action();
    } catch (NotionException $error) {
        throw new ApiException(502, 'notion_failed', $error->getMessage());
    }
}

/** Notion page -> the row shape the Notepad renders. Missing properties stay null. */
function notepad_notion_row(array $page): array
{
    $title = '';
    $select = null;
    foreach ((array) ($page['properties'] ?? []) as $name => $property) {
        if (!is_array($property)) continue;
        $type = (string) ($property['type'] ?? '');
        if (($name === 'Name' || $type === 'title') && $title === '') $title = notepad_notion_rich_text($property['title'] ?? null);
        if (($name === 'Select' || $type === 'select') && $select === null) {
            $value = $property['select'] ?? null;
            $select = is_array($value) ? (string) ($value['name'] ?? '') : null;
        }
    }
    return [
        'id' => (string) ($page['id'] ?? ''),
        'title' => $title,
        'select' => $select,
        'createdTime' => is_string($page['created_time'] ?? null) ? $page['created_time'] : null,
        'lastEditedTime' => is_string($page['last_edited_time'] ?? null) ? $page['last_edited_time'] : null,
        'url' => (string) ($page['url'] ?? ''),
    ];
}

/** Notion's rich-text array as one plain string (titles). */
function notepad_notion_rich_text(mixed $rich): string
{
    if (!is_array($rich)) return '';
    $text = '';
    foreach ($rich as $span) if (is_array($span)) $text .= (string) ($span['plain_text'] ?? '');
    return trim($text);
}

/** @return array{dataSourceId:string, order:string, notes:list<array<string,mixed>>, hasMore:bool} */
function notepad_notion_list(NotionClient $client, string $dataSourceId, int $limit = NOTEPAD_NOTION_PAGE_SIZE): array
{
    $limit = max(1, min($limit, NOTEPAD_NOTION_PAGE_SIZE));
    $response = notepad_notion_guard(fn () => $client->queryDataSource(
        $dataSourceId,
        [],
        [['timestamp' => 'last_edited_time', 'direction' => 'descending']],
        $limit
    ));
    $notes = [];
    foreach (($response['results'] ?? []) as $page) if (is_array($page)) $notes[] = notepad_notion_row($page);
    return [
        'dataSourceId' => $dataSourceId,
        'order' => 'recently edited',
        'notes' => $notes,
        'hasMore' => !empty($response['has_more']),
    ];
}

/* ------------------------------------------------------------------ inline text */

/** Notion rich text -> Markdown inline syntax. The inverse of notepad_notion_rich(). */
function notepad_notion_markdown(array $rich): string
{
    $out = '';
    foreach ($rich as $span) {
        if (!is_array($span)) continue;
        $text = (string) ($span['plain_text'] ?? ($span['text']['content'] ?? ''));
        if ($text === '') continue;
        $style = is_array($span['annotations'] ?? null) ? $span['annotations'] : [];
        if (!empty($style['code'])) {
            $out .= '`' . $text . '`';
            continue;
        }
        if (!empty($style['bold'])) $text = '**' . $text . '**';
        if (!empty($style['italic'])) $text = '*' . $text . '*';
        if (!empty($style['strikethrough'])) $text = '~~' . $text . '~~';
        $href = $span['href'] ?? ($span['text']['link']['url'] ?? null);
        if (is_string($href) && $href !== '') $text = '[' . $text . '](' . $href . ')';
        $out .= $text;
    }
    return $out;
}

/**
 * Markdown inline syntax -> Notion rich text. Markers that do not close stay literal,
 * and markers do not nest: `**a *b***` keeps its asterisks as text.
 *
 * @return list<array<string,mixed>>
 */
function notepad_notion_rich(string $text): array
{
    $pattern = '/`([^`\n]+)`'
        . '|\*\*(?=\S)(.+?)(?<=\S)\*\*'
        . '|~~(?=\S)(.+?)(?<=\S)~~'
        . '|\*(?=\S)([^\n*]+?)(?<=\S)\*'
        . '|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/u';
    $matches = [];
    preg_match_all($pattern, $text, $matches, PREG_SET_ORDER | PREG_OFFSET_CAPTURE | PREG_UNMATCHED_AS_NULL);

    $spans = [];
    $offset = 0;
    foreach ($matches as $match) {
        $start = $match[0][1];
        if ($start > $offset) array_push($spans, ...notepad_notion_spans(substr($text, $offset, $start - $offset), []));
        $offset = $start + strlen($match[0][0]);
        if (isset($match[1][0])) array_push($spans, ...notepad_notion_spans($match[1][0], ['code' => true]));
        elseif (isset($match[2][0])) array_push($spans, ...notepad_notion_spans($match[2][0], ['bold' => true]));
        elseif (isset($match[3][0])) array_push($spans, ...notepad_notion_spans($match[3][0], ['strikethrough' => true]));
        elseif (isset($match[4][0])) array_push($spans, ...notepad_notion_spans($match[4][0], ['italic' => true]));
        else array_push($spans, ...notepad_notion_spans($match[5][0], [], $match[6][0]));
    }
    if ($offset < strlen($text)) array_push($spans, ...notepad_notion_spans(substr($text, $offset), []));
    return $spans;
}

/** @return list<array<string,mixed>> */
function notepad_notion_spans(string $text, array $style, ?string $href = null): array
{
    if ($text === '') return [];
    $spans = [];
    foreach (mb_str_split($text, NOTEPAD_NOTION_SPAN_MAX) as $chunk) {
        $content = ['content' => $chunk];
        if ($href !== null) $content['link'] = ['url' => $href];
        $spans[] = [
            'type' => 'text',
            'text' => $content,
            'annotations' => [
                'bold' => !empty($style['bold']),
                'italic' => !empty($style['italic']),
                'strikethrough' => !empty($style['strikethrough']),
                'underline' => false,
                'code' => !empty($style['code']),
                'color' => 'default',
            ],
        ];
    }
    return $spans;
}

/* ------------------------------------------------------------------ lines and blocks */

/**
 * One Markdown line -> the block it becomes: {type, checked, text}, where text is the
 * inline Markdown after the block marker.
 *
 * @return array{type:string, checked:bool, text:string}
 */
function notepad_notion_parse_line(string $line): array
{
    $line = rtrim($line);
    $entry = static fn (string $type, string $text = '', bool $checked = false): array => ['type' => $type, 'checked' => $checked, 'text' => $text];
    if (preg_match('/^(?:-{3,}|\*{3,}|_{3,})$/', $line)) return $entry('divider');
    if (preg_match('/^(#{1,3})(?:\s+(.*))?$/', $line, $m)) return $entry('heading_' . strlen($m[1]), $m[2] ?? '');
    if (preg_match('/^(?:[-*+]\s+)?\[([ xX])\](?:\s+(.*))?$/', $line, $m)) return $entry('to_do', $m[2] ?? '', trim($m[1]) !== '');
    if (preg_match('/^[-*+](?:\s+(.*))?$/', $line, $m)) return $entry('bulleted_list_item', $m[1] ?? '');
    if (preg_match('/^\d+[.)](?:\s+(.*))?$/', $line, $m)) return $entry('numbered_list_item', $m[1] ?? '');
    if (preg_match('/^>(?:\s?(.*))?$/', $line, $m)) return $entry('quote', $m[1] ?? '');
    return $entry('paragraph', $line);
}

/** A parsed block back to the Markdown line the editor shows. */
function notepad_notion_line(array $entry): string
{
    $text = $entry['text'];
    return match ($entry['type']) {
        'heading_1' => '# ' . $text,
        'heading_2' => '## ' . $text,
        'heading_3' => '### ' . $text,
        'bulleted_list_item' => '- ' . $text,
        'numbered_list_item' => '1. ' . $text,
        'to_do' => ($entry['checked'] ? '- [x] ' : '- [ ] ') . $text,
        'quote' => '> ' . $text,
        'divider' => '---',
        default => $text,
    };
}

/**
 * A Notion block the Notepad models as {id, type, checked, text}; null for every other
 * block type, which the Notepad leaves alone.
 *
 * @return array{id:string, type:string, checked:bool, text:string}|null
 */
function notepad_notion_describe(array $block): ?array
{
    $type = (string) ($block['type'] ?? '');
    if (!in_array($type, NOTEPAD_NOTION_TEXT_TYPES, true) || !is_string($block['id'] ?? null)) return null;
    $payload = is_array($block[$type] ?? null) ? $block[$type] : [];
    $rich = is_array($payload['rich_text'] ?? null) ? $payload['rich_text'] : [];
    return [
        'id' => $block['id'],
        'type' => $type,
        'checked' => $type === 'to_do' && !empty($payload['checked']),
        'text' => $type === 'divider' ? '' : notepad_notion_markdown($rich),
    ];
}

/**
 * The type-specific content Notion expects under a block's type key. Divider content is
 * an empty object, not an empty array, which Notion rejects.
 */
function notepad_notion_block_content(array $entry): array|object
{
    if ($entry['type'] === 'divider') return (object) [];
    $content = ['rich_text' => notepad_notion_rich($entry['text'])];
    if ($entry['type'] === 'to_do') $content['checked'] = $entry['checked'];
    return $content;
}

/** A parsed line as a block to create. */
function notepad_notion_block(array $entry): array
{
    $type = $entry['type'];
    return ['object' => 'block', 'type' => $type, $type => notepad_notion_block_content($entry)];
}

/**
 * The editor's text as lines. Trailing blank lines are not content, so they are not
 * stored; blank lines in the middle are.
 *
 * @return list<string>
 */
function notepad_notion_split(string $body): array
{
    $lines = preg_split('/\r\n?|\n/', $body) ?: [];
    while ($lines !== [] && trim((string) end($lines)) === '') array_pop($lines);
    return $lines;
}

/** @param list<array{id:string, type:string, checked:bool, text:string}> $blocks */
function notepad_notion_body(array $blocks): string
{
    return implode("\n", array_map('notepad_notion_line', $blocks));
}

/**
 * Reads the page's modelled blocks, in order. Pages larger than the sync limit are
 * refused: reading part of one and saving it back would delete the rest.
 *
 * @return array{blocks:list<array{id:string, type:string, checked:bool, text:string}>, hidden:int}
 */
function notepad_notion_entries(NotionClient $client, string $pageId): array
{
    $raw = $client->page_content($pageId, NOTEPAD_NOTION_SYNC_LIMIT + 1);
    if (count($raw) > NOTEPAD_NOTION_SYNC_LIMIT) {
        throw new ApiException(422, 'note_too_long', 'This page is too long to edit here. Edit it in Notion.');
    }
    $blocks = [];
    $hidden = 0;
    foreach ($raw as $block) {
        $entry = notepad_notion_describe($block);
        if ($entry === null) $hidden++;
        else $blocks[] = $entry;
    }
    return ['blocks' => $blocks, 'hidden' => $hidden];
}

/* ------------------------------------------------------------------ sync */

/**
 * The fewest changes that turn the page's blocks into $desired.
 *
 * Blocks that match from the top and from the bottom stay put. The middle is paired up
 * in order: a block of the same type is patched in place, a block of another type is
 * deleted and its line inserted. Extra old blocks are deleted; extra lines are inserted
 * after the last block kept above them. If nothing is kept above an insertion there is
 * nothing to insert after, so the whole page is rewritten (deleted, then appended).
 *
 * Ops, run in order:
 *   ['op' => 'update', 'id', 'block']          patch a block's text or checked state
 *   ['op' => 'delete', 'id']                   archive a block
 *   ['op' => 'insert', 'after', 'blocks']      insert blocks after a block id (null = end)
 *
 * @param list<array{id:string, type:string, checked:bool, text:string}> $existing
 * @param list<array{type:string, checked:bool, text:string}> $desired
 * @return list<array<string,mixed>>
 */
function notepad_notion_plan_sync(array $existing, array $desired): array
{
    $same = static fn (array $old, array $new): bool => $old['type'] === $new['type']
        && $old['checked'] === $new['checked'] && $old['text'] === $new['text'];
    $oldCount = count($existing);
    $newCount = count($desired);
    $shared = min($oldCount, $newCount);

    $head = 0;
    while ($head < $shared && $same($existing[$head], $desired[$head])) $head++;
    $tail = 0;
    while ($tail < $shared - $head && $same($existing[$oldCount - 1 - $tail], $desired[$newCount - 1 - $tail])) $tail++;

    $oldMiddle = array_slice($existing, $head, $oldCount - $head - $tail);
    $newMiddle = array_slice($desired, $head, $newCount - $head - $tail);
    $paired = min(count($oldMiddle), count($newMiddle));
    $anchor = $head > 0 ? $existing[$head - 1]['id'] : null;
    $run = [];
    $ops = [];

    for ($i = 0; $i < $paired; $i++) {
        $old = $oldMiddle[$i];
        $new = $newMiddle[$i];
        if ($old['type'] !== $new['type']) {
            $ops[] = ['op' => 'delete', 'id' => $old['id']];
            $run[] = $new;
            continue;
        }
        if ($run !== []) {
            if ($anchor === null) return notepad_notion_rewrite_plan($existing, $desired);
            $ops[] = ['op' => 'insert', 'after' => $anchor, 'blocks' => $run];
            $run = [];
        }
        if (!$same($old, $new)) $ops[] = ['op' => 'update', 'id' => $old['id'], 'block' => $new];
        $anchor = $old['id'];
    }
    for ($i = $paired; $i < count($oldMiddle); $i++) $ops[] = ['op' => 'delete', 'id' => $oldMiddle[$i]['id']];
    for ($i = $paired; $i < count($newMiddle); $i++) $run[] = $newMiddle[$i];
    if ($run !== []) {
        if ($anchor === null && $tail > 0) return notepad_notion_rewrite_plan($existing, $desired);
        $ops[] = ['op' => 'insert', 'after' => $anchor, 'blocks' => $run];
    }
    return $ops;
}

/** @return list<array<string,mixed>> */
function notepad_notion_rewrite_plan(array $existing, array $desired): array
{
    $ops = [];
    foreach ($existing as $block) $ops[] = ['op' => 'delete', 'id' => $block['id']];
    if ($desired !== []) $ops[] = ['op' => 'insert', 'after' => null, 'blocks' => $desired];
    return $ops;
}

/** Runs a plan against Notion, one request per change, in order. */
function notepad_notion_apply(NotionClient $client, string $pageId, array $ops): void
{
    foreach ($ops as $op) {
        if ($op['op'] === 'delete') {
            $client->call('DELETE', '/blocks/' . rawurlencode($op['id']));
            continue;
        }
        if ($op['op'] === 'update') {
            $type = $op['block']['type'];
            $client->call('PATCH', '/blocks/' . rawurlencode($op['id']), [$type => notepad_notion_block_content($op['block'])]);
            continue;
        }
        // Inserts chain: each chunk goes after the last block the previous chunk created.
        $after = $op['after'];
        $chunks = array_chunk($op['blocks'], NOTEPAD_NOTION_BLOCKS_PER_CALL);
        foreach ($chunks as $index => $chunk) {
            $response = $client->appendBlocks($pageId, array_map('notepad_notion_block', $chunk), $after);
            $created = is_array($response['results'] ?? null) ? $response['results'] : [];
            $last = $created === [] ? null : end($created);
            $after = is_array($last) && is_string($last['id'] ?? null) ? $last['id'] : null;
            if ($after === null && $index < count($chunks) - 1) {
                throw new NotionException('Notion did not return the blocks it created.');
            }
        }
    }
}

/** Makes the page's modelled blocks match the editor's text. Other blocks are left alone. */
function notepad_notion_sync(NotionClient $client, string $pageId, string $body): void
{
    $lines = notepad_notion_split($body);
    if (count($lines) > NOTEPAD_NOTION_SYNC_LIMIT) {
        throw new ApiException(422, 'validation_error', 'This note has too many lines to save here.');
    }
    $desired = array_map('notepad_notion_parse_line', $lines);
    $current = notepad_notion_entries($client, $pageId);
    notepad_notion_apply($client, $pageId, notepad_notion_plan_sync($current['blocks'], $desired));
}

/* ------------------------------------------------------------------ endpoints */

/** @return array<string,mixed> the row plus its text as `body` and the count of hidden blocks */
function notepad_notion_note(NotionClient $client, string $id): array
{
    $id = notepad_notion_input_id($id);
    $page = notepad_notion_guard(fn () => $client->page($id));
    $content = notepad_notion_guard(fn () => notepad_notion_entries($client, $id));
    $row = notepad_notion_row($page);
    if ($row['id'] === '') $row['id'] = $id;
    return $row + ['body' => notepad_notion_body($content['blocks']), 'hidden' => $content['hidden']];
}

/** @return array<string,mixed> the created row, shaped exactly like a list entry */
function notepad_notion_create(NotionClient $client, string $dataSourceId, array $body): array
{
    $title = notepad_notion_input_title($body['title'] ?? null);
    $select = notepad_notion_input_select($body['select'] ?? null);
    $lines = notepad_notion_split(notepad_notion_input_body($body['body'] ?? null));
    if (count($lines) > NOTEPAD_NOTION_SYNC_LIMIT) {
        throw new ApiException(422, 'validation_error', 'This note has too many lines to save here.');
    }

    $properties = ['Name' => ['title' => notion_app_rich_text($title)]];
    if ($select !== null) $properties['Select'] = ['select' => ['name' => $select]];
    $blocks = array_map(fn (string $line) => notepad_notion_block(notepad_notion_parse_line($line)), $lines);

    // The page is created with its first 100 blocks; the rest are appended after them.
    $page = notepad_notion_guard(fn () => $client->createPage($dataSourceId, $properties, true, array_slice($blocks, 0, NOTEPAD_NOTION_BLOCKS_PER_CALL)));
    $pageId = (string) ($page['id'] ?? '');
    if (count($blocks) > NOTEPAD_NOTION_BLOCKS_PER_CALL && $pageId !== '') {
        foreach (array_chunk(array_slice($blocks, NOTEPAD_NOTION_BLOCKS_PER_CALL), NOTEPAD_NOTION_BLOCKS_PER_CALL) as $chunk) {
            notepad_notion_guard(fn () => $client->appendBlocks($pageId, $chunk));
        }
    }
    return notepad_notion_row($page);
}

/**
 * Renames the row when a title or select is sent, and syncs the body when one is sent.
 *
 * @return array<string,mixed> the updated row
 */
function notepad_notion_update(NotionClient $client, array $body): array
{
    $id = notepad_notion_input_id($body['id'] ?? null);
    $properties = [];
    if (array_key_exists('title', $body)) $properties['Name'] = ['title' => notion_app_rich_text(notepad_notion_input_title($body['title']))];
    if (array_key_exists('select', $body)) {
        $select = notepad_notion_input_select($body['select']);
        $properties['Select'] = ['select' => $select === null ? null : ['name' => $select]];
    }

    $page = $properties === []
        ? notepad_notion_guard(fn () => $client->page($id))
        : notepad_notion_guard(fn () => $client->updatePage($id, $properties));
    if (($page['id'] ?? '') === '') $page['id'] = $id;

    if (array_key_exists('body', $body)) {
        $text = notepad_notion_input_body($body['body']);
        notepad_notion_guard(fn () => notepad_notion_sync($client, $id, $text));
    }
    return notepad_notion_row($page);
}

/** Notion cannot delete a data source row: this sends the page to the trash. */
function notepad_notion_delete(NotionClient $client, array $body): array
{
    $id = notepad_notion_input_id($body['id'] ?? null);
    $page = notepad_notion_guard(fn () => $client->call('PATCH', '/pages/' . rawurlencode($id), ['in_trash' => true]));
    return [
        'id' => (string) ($page['id'] ?? $id),
        'trashed' => true,
        'message' => 'Moved to the Notion trash. Notion has no permanent delete here; restore it from Notion if this was a mistake.',
    ];
}

function notepad_notion_input_id(mixed $value): string
{
    $id = api_text($value, 'id', 64, true);
    if (!preg_match('/^[0-9a-fA-F-]{32,36}$/D', $id)) throw new ApiException(422, 'validation_error', 'id must be a Notion page id.');
    return $id;
}

/**
 * Titles are capped, not rejected, up to a sanity ceiling: a pasted paragraph should
 * become a shorter page name instead of a validation dead end.
 */
function notepad_notion_input_title(mixed $value): string
{
    $title = api_text($value, 'title', NOTEPAD_NOTION_TITLE_INPUT_MAX, true);
    return mb_substr(preg_replace('/\s+/u', ' ', $title) ?? $title, 0, NOTEPAD_NOTION_TITLE_MAX);
}

/** @return string|null null clears the select property */
function notepad_notion_input_select(mixed $value): ?string
{
    if ($value === null) return null;
    $select = api_text($value, 'select', NOTEPAD_NOTION_SELECT_MAX);
    return $select === '' ? null : $select;
}

function notepad_notion_input_body(mixed $value): string
{
    if ($value === null) return '';
    return api_text($value, 'body', NOTEPAD_NOTION_BODY_MAX);
}
