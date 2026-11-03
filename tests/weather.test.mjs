import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { weatherRouter } from '../src/routes/weather.js';
import { stateRouter } from '../src/routes/state.js';
import { StateStore } from '../src/stateStore.js';
import { parseWeatherLocation, WEATHER_LOCATION_KEY as key } from '../src/weatherPreferences.js';
import { pool } from '../src/db.js';

const jakarta = {name: 'Jakarta, Indonesia', latitude: -6.2, longitude: 106.8, timezone: 'Asia/Jakarta'};
test('weather locations reject malformed coordinates, timezone and names', () => {
  assert.deepEqual(parseWeatherLocation(JSON.stringify(jakarta)), jakarta);
  for (const value of [null, [], {...jakarta, latitude: 91}, {...jakarta, longitude: '106'}, {...jakarta, timezone: 'bad'}, {...jakarta, name: ''}]) {
    assert.equal(parseWeatherLocation(JSON.stringify(value)), null);
  }
});

test('location save, CSRF, conflict, account isolation and forecast coordinates', async () => {
  const originalFetch = globalThis.fetch;
  const originalRaw = StateStore.prototype.getRaw;
  const originalCas = StateStore.prototype.compareAndSwap;
  const saved = new Map();
  const requested = [];
  StateStore.prototype.getRaw = async function () { return saved.get(this.userId)?.value ?? null; };
  StateStore.prototype.compareAndSwap = async function (_, value, revision) {
    if ((saved.get(this.userId)?.revision ?? null) !== revision) throw Object.assign(new Error('State conflict'), {status: 409});
    const next = 'a'.repeat(64); saved.set(this.userId, {value, revision: next}); return next;
  };
  globalThis.fetch = async (url, options) => {
    if (!String(url).startsWith('https://')) return originalFetch(url, options);
    requested.push(new URL(url));
    if (String(url).includes('geocoding-api')) return Response.json({results: [{...jakarta, name: 'Jakarta', country: 'Indonesia'}]});
    if (String(url).includes('marine-api')) throw new Error('No marine data inland');
    return Response.json({current: {temperature_2m: 29}, daily: {}});
  };
  const app = express(); app.use(express.json());
  app.use((req, res, next) => { req.user = {id: Number(req.headers['x-test-user'] || 1)}; req.csrf = 'test-csrf'; next(); });
  app.use(stateRouter); app.use(weatherRouter);
  const server = await new Promise(resolve => { const instance = app.listen(0, '127.0.0.1', () => resolve(instance)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  const put = (location, revision = null, token = 'test-csrf') => fetch(`${base}/state.php`, {method: 'PUT', headers: {'Content-Type': 'application/json', 'X-CSRF-Token': token}, body: JSON.stringify({key, value: JSON.stringify(location), revision})});
  try {
    assert.equal((await put(jakarta, null, 'wrong')).status, 403);
    assert.equal((await put({...jakarta, latitude: 200})).status, 400);
    const search = await fetch(`${base}/weather.php?search=Jakarta`);
    assert.deepEqual((await search.json()).results, [jakarta]);
    assert.equal((await fetch(`${base}/weather.php?search=x`)).status, 400);
    assert.equal((await put(jakarta)).status, 200);
    assert.equal((await put({...jakarta, name: 'Stale city'})).status, 409);
    const forecast = await fetch(`${base}/weather.php`);
    assert.equal(forecast.status, 200);
    const result = await forecast.json();
    assert.equal(result.location, jakarta.name); assert.equal(result.timezone, jakarta.timezone);
    assert.equal(result.marine, null); assert.equal(result.weather.current.temperature_2m, 29);
    const upstream = requested.find(url => url.hostname === 'api.open-meteo.com');
    assert.equal(upstream.searchParams.get('latitude'), '-6.2');
    assert.equal(upstream.searchParams.get('timezone'), 'Asia/Jakarta');
    assert.equal(upstream.searchParams.get('hourly'), 'uv_index');
    assert.ok(!upstream.searchParams.get('daily').includes('sunrise'));
    assert.ok(!upstream.searchParams.get('daily').includes('uv_index_max'));
    const second = await (await fetch(`${base}/weather.php`, {headers: {'X-Test-User': '2'}})).json();
    assert.notEqual(second.location, jakarta.name);
    assert.equal(saved.has(2), false);
  } finally {
    globalThis.fetch = originalFetch; StateStore.prototype.getRaw = originalRaw; StateStore.prototype.compareAndSwap = originalCas;
    await new Promise(resolve => server.close(resolve)); await pool.end();
  }
});
