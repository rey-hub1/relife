<?php

declare(strict_types=1);

/**
 * Applies the model/connection block at the top of AGENTS.md to the assistant
 * settings, through the app's own save path (the secrets stay sealed with
 * AES-256-GCM and are never touched here).
 *
 *   php tools/apply-agent-config.php
 *
 * Only provider, base_url, model and notion_version are read from
 * AGENTS.md. The API key and the tokens in the database are preserved, so this
 * is a safe way to swap the model.
 */

require dirname(__DIR__) . '/db.php';
require dirname(__DIR__) . '/lib/assistant.php';

$GLOBALS['life_os_request_user_id'] = 1;

$agentsFile = dirname(__DIR__) . '/AGENTS.md';
$markdown = @file_get_contents($agentsFile);
if ($markdown === false) {
    fwrite(STDERR, "Cannot read $agentsFile\n");
    exit(1);
}

// The block under "## Model & koneksi AI": the first fenced ```yaml … ``` after it.
$section = strstr($markdown, '## Model & koneksi AI');
if ($section === false) {
    fwrite(STDERR, "AGENTS.md no longer has a '## Model & koneksi AI' section.\n");
    exit(1);
}
if (!preg_match('/```yaml\s*\n(.*?)```/s', $section, $match)) {
    fwrite(STDERR, "No ```yaml block found under '## Model & koneksi AI'.\n");
    exit(1);
}

$values = [];
foreach (explode("\n", $match[1]) as $line) {
    $line = trim($line);
    if ($line === '' || str_starts_with($line, '#')) continue;
    if (!preg_match('/^([a-z0-9_]+)\s*:\s*(.+?)\s*$/D', $line, $pair)) {
        fwrite(STDERR, "Not a key: value line: $line\n");
        exit(1);
    }
    $values[$pair[1]] = trim($pair[2], "\"'");
}

foreach (['provider', 'base_url', 'model'] as $required) {
    if (($values[$required] ?? '') === '') {
        fwrite(STDERR, "AGENTS.md is missing '$required' in the model block.\n");
        exit(1);
    }
}

$db = life_os_db();
$current = assistant_config($db);

// Everything not listed in AGENTS.md keeps its current value: this script must
// never silently reset the approval gate, the system prompt or the tool list.
$body = [
    'provider' => $values['provider'],
    'model' => $values['model'],
    'base_url' => $values['base_url'],
    'notion_version' => $values['notion_version'] ?? $current['notion_version'],
    'confirm_mutations' => $current['confirm_mutations'],
    'system_prompt' => trim((string) ((assistant_settings($db) ?? [])['system_prompt'] ?? '')),
    'enabled_tools' => $current['enabled_tools'],
];

try {
    $view = assistant_save_settings($db, $body);
} catch (Throwable $error) {
    fwrite(STDERR, 'Apply failed: ' . $error->getMessage() . "\n");
    exit(1);
}

printf("provider   : %s\n", $view['provider']);
printf("model      : %s\n", $view['model']);
printf("baseUrl    : %s\n", $view['baseUrl']);
printf("notionVer  : %s\n", $view['notionVersion']);
printf("ready      : %s\n", $view['ready'] ? 'true' : 'false');
printf("hasKey     : %s (untouched by this script)\n", $view['hasKey'] ? 'true' : 'false');
printf("hasNotion  : %s\n", $view['hasNotionToken'] ? 'true' : 'false');
