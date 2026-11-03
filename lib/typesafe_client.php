<?php

declare(strict_types=1);

/**
 * Typesafe AI (Jev) client.
 *
 * Jev does not chat. One request carries a state and typed questions (choice, score,
 * noul) and the answer comes back with calibrated probabilities, so software can decide
 * whether to act on its own or hand the message to a language model. LifeOS uses it as
 * a cheap preflight in front of the assistant, the same way the WhatsApp n8n flow does.
 *
 * Docs: https://docs.typesafe.ai/introduction/quickstart
 */
const TYPESAFE_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
const TYPESAFE_MODEL = 'jev-latest';

final class TypesafeException extends RuntimeException
{
}

/** @return array{status:int, body:string} */
function typesafe_http(string $method, string $url, array $headers, ?string $body): array
{
    $handle = curl_init($url);
    curl_setopt_array($handle, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 5,
        // A preflight that is slower than the model it is trying to skip is worthless.
        CURLOPT_TIMEOUT => 15,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_HTTPHEADER => array_merge(['Accept: application/json', 'Content-Type: application/json'], $headers),
        CURLOPT_USERAGENT => 'ReLife/1.0',
        CURLOPT_POSTFIELDS => $body ?? '',
    ]);
    $response = curl_exec($handle);
    $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
    if ($response === false) throw new TypesafeException('Could not reach Typesafe AI.');
    return ['status' => $status, 'body' => (string) $response];
}

/**
 * @param array<string,mixed> $state     what to evaluate (sent as JSON)
 * @param array<string,array> $questions keyed by your own ids
 * @return array<string,array>           answers keyed by the same ids
 */
function typesafe_ask(string $apiKey, array $state, array $questions, ?callable $http = null): array
{
    $http ??= 'typesafe_http';
    $payload = json_encode(['state' => $state, 'model' => TYPESAFE_MODEL, 'questions' => $questions], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    $response = $http('POST', TYPESAFE_ENDPOINT, ['Authorization: Bearer ' . $apiKey], $payload);
    $data = json_decode($response['body'], true);
    if ($response['status'] < 200 || $response['status'] >= 300 || !is_array($data)) {
        $detail = is_array($data) ? (string) ($data['error']['message'] ?? $data['message'] ?? '') : '';
        $detail = str_replace($apiKey, '[key]', mb_substr(trim($detail), 0, 200));
        throw new TypesafeException(match ($response['status']) {
            401, 403 => 'Typesafe AI rejected the API key.',
            429 => 'Typesafe AI rate limit reached.',
            default => 'Typesafe AI failed (' . $response['status'] . ')' . ($detail !== '' ? ': ' . $detail : '.'),
        });
    }
    $answers = $data['answers'] ?? null;
    if (!is_array($answers)) throw new TypesafeException('Typesafe AI returned no answers.');
    return $answers;
}
