<?php
declare(strict_types=1);

/** A location is account state; operator coordinates remain the fallback. */
function life_os_validate_weather_location(mixed $value): ?array
{
    if (!is_array($value) || !is_string($value['name'] ?? null) || trim($value['name']) === '' || strlen($value['name']) > 240) return null;
    foreach (['latitude' => 90, 'longitude' => 180] as $key => $limit) {
        if (!is_int($value[$key] ?? null) && !is_float($value[$key] ?? null)) return null;
        if (!is_finite((float) $value[$key]) || abs($value[$key]) > $limit) return null;
    }
    if (!is_string($value['timezone'] ?? null) || !in_array($value['timezone'], DateTimeZone::listIdentifiers(), true)) return null;
    return ['name' => trim($value['name']), 'latitude' => (float) $value['latitude'], 'longitude' => (float) $value['longitude'], 'timezone' => $value['timezone']];
}
