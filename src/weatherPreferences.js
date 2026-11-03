export const WEATHER_LOCATION_KEY = 'edi_weather_location_v1';

export function validWeatherLocation(value) {
  if (!value || typeof value.name !== 'string' || !value.name.trim() || Buffer.byteLength(value.name) > 240) return null;
  for (const [key, limit] of [['latitude', 90], ['longitude', 180]]) {
    if (!Number.isFinite(value[key]) || Math.abs(value[key]) > limit) return null;
  }
  if (typeof value.timezone !== 'string' || (!value.timezone.includes('/') && value.timezone !== 'UTC')) return null;
  try { new Intl.DateTimeFormat('en', {timeZone: value.timezone}); } catch { return null; }
  return {name: value.name.trim(), latitude: value.latitude, longitude: value.longitude, timezone: value.timezone};
}

export function parseWeatherLocation(raw) {
  try { return validWeatherLocation(JSON.parse(raw)); } catch { return null; }
}
