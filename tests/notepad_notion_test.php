<?php

declare(strict_types=1);

require_once dirname(__DIR__) . '/lib/notepad_notion.php';

function check(bool $condition, string $message): void
{
    if ($condition) return;
    fwrite(STDERR, "FAIL: $message\n");
    exit(1);
}

/** In-memory stand-in for the Notion blocks API: enough for the Notepad's sync. */
final class FakeNotionBlocks
{
    /** @var list<array<string,mixed>> */
    public array $blocks = [];
    public int $requests = 0;
    private int $seq = 0;

    public function http(string $method, string $url, array $headers, ?string $body): array
    {
        $this->requests++;
        $path = (string) parse_url($url, PHP_URL_PATH);
        $data = $body === null ? [] : (json_decode($body, true) ?? []);

        if (preg_match('#/blocks/[^/]+/children$#', $path)) {
            if ($method === 'GET') return $this->ok(['object' => 'list', 'results' => $this->blocks, 'has_more' => false, 'next_cursor' => null]);
            if ($method === 'PATCH') {
                $created = [];
                foreach ($data['children'] as $child) {
                    $type = $child['type'];
                    $created[] = ['object' => 'block', 'id' => 'blk' . (++$this->seq), 'type' => $type, $type => $child[$type] ?? []];
                }
                $index = count($this->blocks);
                if (isset($data['after'])) {
                    $found = $this->indexOf((string) $data['after']);
                    if ($found === null) return ['status' => 400, 'body' => json_encode(['message' => 'after not found'])];
                    $index = $found + 1;
                }
                array_splice($this->blocks, $index, 0, $created);
                return $this->ok(['object' => 'list', 'results' => $created]);
            }
        }

        if (preg_match('#/blocks/([^/]+)$#', $path, $m)) {
            $index = $this->indexOf($m[1]);
            if ($index === null) return ['status' => 404, 'body' => json_encode(['message' => 'missing block'])];
            if ($method === 'DELETE') {
                array_splice($this->blocks, $index, 1);
                return $this->ok(['object' => 'block', 'archived' => true]);
            }
            if ($method === 'PATCH') {
                $type = (string) $this->blocks[$index]['type'];
                $this->blocks[$index][$type] = array_merge($this->blocks[$index][$type] ?? [], (array) ($data[$type] ?? []));
                return $this->ok($this->blocks[$index]);
            }
        }
        return ['status' => 404, 'body' => json_encode(['message' => "unhandled $method $path"])];
    }

    private function ok(array $data): array
    {
        return ['status' => 200, 'body' => json_encode($data)];
    }

    private function indexOf(string $id): ?int
    {
        foreach ($this->blocks as $index => $block) if ($block['id'] === $id) return $index;
        return null;
    }
}

function fake_client(FakeNotionBlocks $fake): NotionClient
{
    return new NotionClient('test-token', NOTION_DEFAULT_VERSION, [$fake, 'http']);
}

/** Current editor text, as the Notepad would show it. */
function current_body(NotionClient $client, string $pageId): string
{
    $entries = notepad_notion_entries($client, $pageId);
    return notepad_notion_body($entries['blocks']);
}

// 1. Inline Markdown survives a round trip through Notion rich text.
foreach (['plain', '**bold** and *italic*', '~~gone~~ and `code`', '[site](https://example.com) end', 'a * b * c', 'trailing **open'] as $sample) {
    $back = notepad_notion_markdown(notepad_notion_rich($sample));
    check($back === $sample, "inline round trip changed '$sample' into '$back'");
}
$bold = notepad_notion_rich('**x**');
check(($bold[0]['annotations']['bold'] ?? false) === true, 'bold markers become a bold annotation');
check(($bold[0]['text']['content'] ?? '') === 'x', 'bold markers are removed from the text');
$long = notepad_notion_rich(str_repeat('a', 4000));
check(count($long) === 3 && strlen((string) $long[0]['text']['content']) <= 2000, 'long text is split into Notion-sized spans');

// 2. Each Markdown line becomes the right block.
$lines = [
    '' => ['paragraph', '', false],
    'hello' => ['paragraph', 'hello', false],
    '# Title' => ['heading_1', 'Title', false],
    '## Sub' => ['heading_2', 'Sub', false],
    '### Small' => ['heading_3', 'Small', false],
    '#' => ['heading_1', '', false],
    '#hashtag' => ['paragraph', '#hashtag', false],
    '- item' => ['bulleted_list_item', 'item', false],
    '* star' => ['bulleted_list_item', 'star', false],
    '1. step' => ['numbered_list_item', 'step', false],
    '- [ ] todo' => ['to_do', 'todo', false],
    '- [x] done' => ['to_do', 'done', true],
    '[ ] bare' => ['to_do', 'bare', false],
    '> quote' => ['quote', 'quote', false],
    '---' => ['divider', '', false],
    '**bold** line' => ['paragraph', '**bold** line', false],
];
foreach ($lines as $line => [$type, $text, $checked]) {
    $entry = notepad_notion_parse_line($line);
    check($entry['type'] === $type && $entry['text'] === $text && $entry['checked'] === $checked,
        "parse '$line' gave {$entry['type']}/{$entry['text']}");
    // Parsing what the editor shows again must give the same block.
    check(notepad_notion_parse_line(notepad_notion_line($entry)) === $entry, "line round trip changed '$line'");
}

// 3. The planner keeps the request count low for ordinary edits.
$a = ['id' => 'a', 'type' => 'paragraph', 'checked' => false, 'text' => 'a'];
$b = ['id' => 'b', 'type' => 'paragraph', 'checked' => false, 'text' => 'b'];
$c = ['id' => 'c', 'type' => 'paragraph', 'checked' => false, 'text' => 'c'];
$parsed = static fn (string ...$texts): array => array_map('notepad_notion_parse_line', $texts);

$ops = notepad_notion_plan_sync([$a, $b], $parsed('a', 'b', 'c'));
check(count($ops) === 1 && $ops[0]['op'] === 'insert' && $ops[0]['after'] === 'b', 'appending a line is one insert after the last block');

$ops = notepad_notion_plan_sync([$a, $b, $c], $parsed('a', 'B', 'c'));
check(count($ops) === 1 && $ops[0]['op'] === 'update' && $ops[0]['id'] === 'b', 'editing one middle line is one update');

$ops = notepad_notion_plan_sync([$a, $b, $c], $parsed('a', 'c'));
check(count($ops) === 1 && $ops[0]['op'] === 'delete' && $ops[0]['id'] === 'b', 'deleting one middle line is one delete');

$ops = notepad_notion_plan_sync([$a, $b], $parsed('x', 'a', 'b'));
check(end($ops)['op'] === 'insert' && end($ops)['after'] === null, 'inserting above the first block rewrites the page');

// 4. Random edits: whatever the editor sends, the page reads back the same way.
$vocabulary = ['# Title', '## Sub', '### Small', '- item', '- [ ] todo', '- [x] done', '> quote',
    '1. step', '---', 'plain text', '', '**bold** and *it*', '[link](https://example.com)', '~~gone~~', '`code`', '   '];
mt_srand(7);
$fake = new FakeNotionBlocks();
$fake->blocks[] = ['object' => 'block', 'id' => 'hidden-image', 'type' => 'image', 'image' => ['type' => 'external']];
$client = fake_client($fake);
notepad_notion_sync($client, 'page', implode("\n", ['start', '- one', '- two']));

for ($round = 0; $round < 400; $round++) {
    $body = current_body($client, 'page');
    $lines = $body === '' ? [] : explode("\n", $body);
    $action = mt_rand(0, 4);
    $word = $vocabulary[mt_rand(0, count($vocabulary) - 1)];
    if ($action === 0 || $lines === []) array_splice($lines, mt_rand(0, count($lines)), 0, [$word]);
    elseif ($action === 1) array_splice($lines, mt_rand(0, count($lines) - 1), 1);
    elseif ($action === 2) $lines[mt_rand(0, count($lines) - 1)] = $word;
    else $lines[mt_rand(0, count($lines) - 1)] .= ' edited'; // same block type, new text: a patch

    $edited = implode("\n", $lines);
    notepad_notion_sync($client, 'page', $edited);

    $expected = implode("\n", array_map(
        static fn (string $line): string => notepad_notion_line(notepad_notion_parse_line($line)),
        notepad_notion_split($edited)
    ));
    $actual = current_body($client, 'page');
    check($actual === $expected, "round $round: expected " . json_encode($expected) . ' got ' . json_encode($actual));
    check(count(array_filter($fake->blocks, static fn (array $block): bool => $block['type'] === 'image')) === 1,
        "round $round: a block the Notepad does not model was touched");
}

// 5. Pages the Notepad cannot read in full are refused, not cut short.
$big = new FakeNotionBlocks();
for ($i = 0; $i <= NOTEPAD_NOTION_SYNC_LIMIT; $i++) {
    $big->blocks[] = ['object' => 'block', 'id' => 'p' . $i, 'type' => 'paragraph', 'paragraph' => ['rich_text' => []]];
}
try {
    notepad_notion_entries(fake_client($big), 'page');
    check(false, 'a page over the sync limit should be refused');
} catch (ApiException $error) {
    check($error->status === 422, 'an oversized page should be a 422');
}

echo "Notepad Notion sync checks passed.\n";
