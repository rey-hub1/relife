<?php

declare(strict_types=1);

require_once __DIR__ . '/api_response.php';

/**
 * Minimal Notion REST client for the assistant.
 *
 * Deliberately not the full API: the model gets search + read + write on pages and
 * data sources, which covers "Notion nyambung ke LifeOS" without exposing the whole
 * surface. Version defaults to 2025-09-03, where databases are addressed as data
 * sources (Notion renamed them); older versions are still accepted for reads.
 */
const NOTION_DEFAULT_VERSION = '2025-09-03';

final class NotionException extends RuntimeException
{
    public function __construct(string $message, public int $status = 0) { parent::__construct($message); }
}

/** @return array{status:int, body:string} */
function notion_http(string $method, string $url, array $headers, ?string $body): array
{
    $handle = curl_init($url);
    curl_setopt_array($handle, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_TIMEOUT => 60,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_HTTPHEADER => array_merge(['Accept: application/json'], $body === null ? [] : ['Content-Type: application/json'], $headers),
        CURLOPT_USERAGENT => 'LifeOS assistant/1.0',
    ]);
    if ($body !== null) curl_setopt($handle, CURLOPT_POSTFIELDS, $body);
    if (PHP_OS_FAMILY === 'Windows' && defined('CURLSSLOPT_NATIVE_CA')) curl_setopt($handle, CURLOPT_SSL_OPTIONS, CURLSSLOPT_NATIVE_CA);
    $response = curl_exec($handle);
    $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
    if ($response === false) throw new NotionException('Could not reach Notion. Check the connection and try again.');
    return ['status' => $status, 'body' => (string) $response];
}

final class NotionClient
{
    public function __construct(
        private string $token,
        private string $version = NOTION_DEFAULT_VERSION,
        private $http = null,
    ) {
        $this->http ??= 'notion_http';
    }

    private function headers(): array
    {
        return ['Authorization: Bearer ' . $this->token, 'Notion-Version: ' . $this->version];
    }

    /** @return array<string,mixed> */
    public function call(string $method, string $path, ?array $payload = null): array
    {
        $body = $payload === null ? null : json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $response = ($this->http)($method, 'https://api.notion.com/v1' . $path, $this->headers(), $body);
        $data = json_decode($response['body'], true);
        if ($response['status'] >= 200 && $response['status'] < 300 && is_array($data)) return $data;
        $detail = is_array($data) ? (string) ($data['message'] ?? '') : '';
        $detail = str_replace($this->token, '[token]', mb_substr(trim($detail), 0, 240));
        $message = match ($response['status']) {
            401, 403 => 'Notion rejected the token, or the page was not shared with the integration.',
            404 => 'Notion could not find that page, database or data source.',
            429 => 'Notion is rate limiting this token. Try again shortly.',
            default => 'Notion returned an error (HTTP ' . $response['status'] . ').',
        };
        throw new NotionException($message . ($detail !== '' ? ' ' . $detail : ''), $response['status']);
    }

    /** @return list<array<string,mixed>> */
    public function search(string $query = '', ?string $object = null, int $limit = 20): array
    {
        $payload = ['page_size' => max(1, min($limit, 100))];
        if ($query !== '') $payload['query'] = $query;
        // 2025-09-03 replaced the "database" search filter with "data_source".
        if ($object !== null) $payload['filter'] = ['value' => $object, 'property' => 'object'];
        $data = $this->call('POST', '/search', $payload);
        return array_values(array_filter($data['results'] ?? [], 'is_array'));
    }

    public function page(string $pageId): array { return $this->call('GET', '/pages/' . rawurlencode($pageId)); }

    /** Block children as readable lines; nested children are indented one level. */
    public function page_content(string $pageId, int $limit = 200): array
    {
        $blocks = [];
        $cursor = null;
        while (count($blocks) < $limit) {
            $query = '?page_size=' . min(100, $limit - count($blocks)) . ($cursor !== null ? '&start_cursor=' . rawurlencode($cursor) : '');
            $data = $this->call('GET', '/blocks/' . rawurlencode($pageId) . '/children' . $query);
            foreach ($data['results'] ?? [] as $block) if (is_array($block)) $blocks[] = $block;
            $cursor = $data['next_cursor'] ?? null;
            if (empty($data['has_more']) || !is_string($cursor)) break;
        }
        return $blocks;
    }

    /** @return array<string,mixed> */
    public function queryDataSource(string $dataSourceId, array $filter = [], array $sorts = [], int $limit = 50): array
    {
        $payload = ['page_size' => max(1, min($limit, 100))];
        if ($filter !== []) $payload['filter'] = $filter;
        if ($sorts !== []) $payload['sorts'] = $sorts;
        return $this->call('POST', '/data_sources/' . rawurlencode($dataSourceId) . '/query', $payload);
    }

    public function createPage(string $parentId, array $properties, bool $dataSource = true, array $children = []): array
    {
        $payload = [
            'parent' => $dataSource ? ['type' => 'data_source_id', 'data_source_id' => $parentId] : ['type' => 'page_id', 'page_id' => $parentId],
            'properties' => $properties,
        ];
        if ($children !== []) $payload['children'] = $children;
        return $this->call('POST', '/pages', $payload);
    }

    public function updatePage(string $pageId, array $properties): array
    {
        return $this->call('PATCH', '/pages/' . rawurlencode($pageId), ['properties' => $properties]);
    }

    /**
     * Appends blocks at the end of the page, or right after the block $after when given.
     * Returns Notion's response; its "results" are the blocks that were created.
     */
    public function appendBlocks(string $pageId, array $blocks, ?string $after = null): array
    {
        $payload = ['children' => $blocks];
        if ($after !== null) $payload['after'] = $after;
        return $this->call('PATCH', '/blocks/' . rawurlencode($pageId) . '/children', $payload);
    }
}

/** Notion block -> plain text, so the model does not have to parse rich text itself. */
function notion_block_text(array $block): string
{
    $type = (string) ($block['type'] ?? '');
    $payload = $block[$type] ?? [];
    $rich = is_array($payload['rich_text'] ?? null) ? $payload['rich_text'] : [];
    $text = '';
    foreach ($rich as $span) $text .= (string) ($span['plain_text'] ?? '');
    return match ($type) {
        'divider' => '---',
        'to_do' => ((!empty($payload['checked'])) ? '[x] ' : '[ ] ') . $text,
        'bulleted_list_item', 'numbered_list_item', 'toggle', 'quote', 'callout', 'paragraph', 'heading_1', 'heading_2', 'heading_3', 'code' => $text,
        'child_page', 'child_database' => (string) ($payload['title'] ?? $type),
        default => $text,
    };
}

/** Human-readable title for a database, data source or page search result. */
function notion_result_title(array $item): string
{
    $title = $item['title'] ?? null;
    if (is_array($title)) {
        $text = '';
        foreach ($title as $span) $text .= (string) ($span['plain_text'] ?? '');
        return $text;
    }
    foreach (($item['properties'] ?? []) as $property) {
        if (($property['type'] ?? '') === 'title' && is_array($property['title'] ?? null)) {
            $text = '';
            foreach ($property['title'] as $span) $text .= (string) ($span['plain_text'] ?? '');
            return $text;
        }
    }
    return '';
}
