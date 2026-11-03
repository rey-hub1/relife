import express from 'express';
import { requireAuth } from '../auth.js';
import { config } from '../config.js';
import { StateStore } from '../stateStore.js';
import { WEATHER_LOCATION_KEY, parseWeatherLocation, validWeatherLocation } from '../weatherPreferences.js';

export const weatherRouter = express.Router();
async function providerJson(url) {
  const response = await fetch(url, {headers: {Accept: 'application/json', 'User-Agent': 'ReLife weather/1.0'}, signal: AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error('Weather provider unavailable');
  const data = await response.json();
  if (data.error) throw new Error('Weather provider error');
  return data;
}
weatherRouter.get('/weather.php', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if ('search' in req.query) {
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
    if (search.length < 2 || Buffer.byteLength(search) > 120) return res.status(400).json({error: 'Enter a city name (2–120 characters).'});
    try {
      const data = await providerJson(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({name: search, count: '8', language: 'en', format: 'json'})}`);
      const results = (data.results || []).map(item => validWeatherLocation({...item, name: [...new Set([item.name, item.admin1, item.country].filter(Boolean))].join(', ')})).filter(Boolean);
      return res.json({results});
    } catch { return res.status(502).json({error: 'City search is unavailable. Try again.'}); }
  }
  try {
    const saved = parseWeatherLocation(await new StateStore(req.user.id).getRaw(WEATHER_LOCATION_KEY));
    const {latitude, longitude} = saved || config.weather;
    const location = saved?.name || config.weather.location;
    const timezone = saved?.timezone || config.timezone;
    const common = new URLSearchParams({latitude, longitude, timezone});
    const weatherUrl = `https://api.open-meteo.com/v1/forecast?${common}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m,wind_direction_10m,is_day&hourly=uv_index&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&forecast_days=8`;
    const marineUrl = `https://marine-api.open-meteo.com/v1/marine?${common}&hourly=sea_level_height_msl&current=sea_level_height_msl&forecast_days=2&cell_selection=sea`;
    const [weather, marine] = await Promise.allSettled([providerJson(weatherUrl), providerJson(marineUrl)]);
    const result = {location, timezone, weather: weather.status === 'fulfilled' ? weather.value : null, marine: marine.status === 'fulfilled' ? marine.value : null};
    return res.status(result.weather ? 200 : 502).json(result);
  } catch { return res.status(503).json({error: 'Weather configuration unavailable.'}); }
});
