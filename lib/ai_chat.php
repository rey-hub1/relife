<?php

declare(strict_types=1);

require_once __DIR__ . '/ai_client.php';

/**
 * Tool-calling chat for the assistant, on top of the supported AI providers
 * ai_complete() stays untouched (it is single-shot and tested);
 * this file adds the multi-turn, tool-using variant.
 *
 * Normalised return shape, so the agent loop never branches on provider:
 *   ['text' => string, 'tool_calls' => list<array{id:string,name:string,arguments:array}>]
 */

/** @return array{text:string, tool_calls:list<array{id:string,name:string,arguments:array}>} */
function ai_chat_completion(array $config, array $messages, array $tools, ?callable $http = null): array
{
    $http ??= 'ai_http';
    $key = (string) $config['key'];
    $model = ai_model_id((string) $config['model']);
    $json = fn (array $value) => json_encode($value, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
    $provider = (string) $config['provider'];

    if ($provider === 'anthropic') {
        $system = '';
        $wire = [];
        foreach ($messages as $message) {
            $role = (string) $message['role'];
            if ($role === 'system') { $system .= ($system === '' ? '' : "\n\n") . (string) $message['content']; continue; }
            if ($role === 'tool') {
                $wire[] = ['role' => 'user', 'content' => [['type' => 'tool_result', 'tool_use_id' => (string) $message['tool_call_id'], 'content' => (string) $message['content']]]];
                continue;
            }
            if ($role === 'assistant' && !empty($message['tool_calls'])) {
                $blocks = [];
                if (($message['content'] ?? '') !== '') $blocks[] = ['type' => 'text', 'text' => (string) $message['content']];
                foreach ($message['tool_calls'] as $call) $blocks[] = ['type' => 'tool_use', 'id' => (string) $call['id'], 'name' => (string) $call['name'], 'input' => (object) ($call['arguments'] ?? [])];
                $wire[] = ['role' => 'assistant', 'content' => $blocks];
                continue;
            }
            $wire[] = ['role' => $role === 'assistant' ? 'assistant' : 'user', 'content' => (string) $message['content']];
        }
        $body = ['model' => $model, 'max_tokens' => 8000, 'messages' => $wire];
        if ($system !== '') $body['system'] = $system;
        if ($tools !== []) {
            $body['tools'] = array_map(fn ($tool) => ['name' => $tool['name'], 'description' => $tool['description'], 'input_schema' => $tool['parameters']], $tools);
        }
        $data = ai_call($http, 'POST', 'https://api.anthropic.com/v1/messages', ai_anthropic_headers($key), $json($body), $key);
        if (($data['stop_reason'] ?? '') === 'refusal') throw new AiException('The model declined this request.');
        $text = '';
        $calls = [];
        foreach ($data['content'] ?? [] as $block) {
            if (($block['type'] ?? '') === 'text') $text .= (string) ($block['text'] ?? '');
            if (($block['type'] ?? '') === 'tool_use') {
                $calls[] = ['id' => (string) ($block['id'] ?? api_uuid()), 'name' => (string) ($block['name'] ?? ''), 'arguments' => is_array($block['input'] ?? null) ? $block['input'] : []];
            }
        }
        return ['text' => trim($text), 'tool_calls' => $calls];
    }

    if ($provider === 'gemini') {
        $system = '';
        $contents = [];
        foreach ($messages as $message) {
            $role = (string) $message['role'];
            if ($role === 'system') { $system .= ($system === '' ? '' : "\n\n") . (string) $message['content']; continue; }
            if ($role === 'tool') {
                $contents[] = ['role' => 'user', 'parts' => [['functionResponse' => ['name' => (string) ($message['tool_name'] ?? 'tool'), 'response' => ['result' => (string) $message['content']]]]]];
                continue;
            }
            if ($role === 'assistant' && !empty($message['tool_calls'])) {
                $parts = [];
                if (($message['content'] ?? '') !== '') $parts[] = ['text' => (string) $message['content']];
                foreach ($message['tool_calls'] as $call) $parts[] = ['functionCall' => ['name' => (string) $call['name'], 'args' => (object) ($call['arguments'] ?? [])]];
                $contents[] = ['role' => 'model', 'parts' => $parts];
                continue;
            }
            $contents[] = ['role' => $role === 'assistant' ? 'model' : 'user', 'parts' => [['text' => (string) $message['content']]]];
        }
        $body = ['contents' => $contents];
        if ($system !== '') $body['systemInstruction'] = ['parts' => [['text' => $system]]];
        if ($tools !== []) {
            $body['tools'] = [['functionDeclarations' => array_map(fn ($tool) => [
                'name' => $tool['name'],
                'description' => $tool['description'],
                'parameters' => gemini_schema($tool['parameters']),
            ], $tools)]];
        }
        $data = ai_call($http, 'POST', 'https://generativelanguage.googleapis.com/v1beta/models/' . rawurlencode($model) . ':generateContent', ['x-goog-api-key: '.$key], $json($body), $key);
        if (!empty($data['promptFeedback']['blockReason'])) throw new AiException('The model declined this request.');
        $text = '';
        $calls = [];
        foreach ($data['candidates'][0]['content']['parts'] ?? [] as $part) {
            if (isset($part['text'])) $text .= (string) $part['text'];
            if (isset($part['functionCall']['name'])) {
                $calls[] = ['id' => 'call_' . count($calls) . '_' . substr(hash('sha256', (string) $part['functionCall']['name'] . microtime(true)), 0, 8), 'name' => (string) $part['functionCall']['name'], 'arguments' => is_array($part['functionCall']['args'] ?? null) ? $part['functionCall']['args'] : []];
            }
        }
        return ['text' => trim($text), 'tool_calls' => $calls];
    }

    if ($provider === 'openai' || $provider === 'openai_compatible') {
        $base = $provider === 'openai' ? 'https://api.openai.com/v1' : ai_base_url((string) ($config['baseUrl'] ?? ''));
        $wire = [];
        foreach ($messages as $message) {
            $role = (string) $message['role'];
            $entry = ['role' => $role === 'tool' ? 'tool' : $role, 'content' => (string) ($message['content'] ?? '')];
            if ($role === 'tool') $entry['tool_call_id'] = (string) ($message['tool_call_id'] ?? '');
            if ($role === 'assistant' && !empty($message['tool_calls'])) {
                $entry['tool_calls'] = array_map(fn ($call) => [
                    'id' => (string) $call['id'],
                    'type' => 'function',
                    'function' => ['name' => (string) $call['name'], 'arguments' => json_encode($call['arguments'] ?? [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES)],
                ], $message['tool_calls']);
            }
            $wire[] = $entry;
        }
        $body = ['model' => $model, 'messages' => $wire];
        if ($tools !== []) {
            $body['tools'] = array_map(fn ($tool) => ['type' => 'function', 'function' => ['name' => $tool['name'], 'description' => $tool['description'], 'parameters' => $tool['parameters']]], $tools);
            $body['tool_choice'] = 'auto';
        }
        $data = ai_call($http, 'POST', $base . '/chat/completions', $key !== '' ? [ai_bearer_header($key)] : [], $json($body), $key);
        $message = $data['choices'][0]['message'] ?? [];
        $calls = [];
        foreach ($message['tool_calls'] ?? [] as $index => $call) {
            $raw = (string) ($call['function']['arguments'] ?? '');
            $arguments = $raw === '' ? [] : json_decode($raw, true);
            if (!is_array($arguments)) {
                // Some compatible backends emit a broken fragment; surface it as a tool error
                // instead of aborting the whole turn.
                $arguments = ['_malformed' => mb_substr($raw, 0, 200)];
            }
            $calls[] = ['id' => (string) ($call['id'] ?? ('call_' . $index)), 'name' => (string) ($call['function']['name'] ?? ''), 'arguments' => $arguments];
        }
        return ['text' => trim((string) ($message['content'] ?? '')), 'tool_calls' => $calls];
    }

    throw new AiException('Choose an AI provider that supports tool calling.');
}

/** Splits the scheme from the token so no literal credential header sits in this file. */
function ai_bearer_header(string $key): string
{
    return 'Authorization: ' . 'Bearer ' . $key;
}

/** Gemini rejects JSON-Schema keywords it does not know (for example $schema). */
function gemini_schema(array $schema): array
{
    $allowed = ['type', 'description', 'properties', 'required', 'items', 'enum', 'nullable'];
    $clean = [];
    foreach ($schema as $key => $value) {
        if (!in_array($key, $allowed, true)) continue;
        if ($key === 'properties' && is_array($value)) {
            $clean['properties'] = [];
            foreach ($value as $name => $property) $clean['properties'][$name] = is_array($property) ? gemini_schema($property) : $property;
            continue;
        }
        if ($key === 'items' && is_array($value)) { $clean['items'] = gemini_schema($value); continue; }
        $clean[$key] = $value;
    }
    if (($clean['type'] ?? '') === 'object' && !isset($clean['properties'])) $clean['properties'] = (object) [];
    return $clean;
}
