import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

const source = readFileSync(new URL('../public_html/assets/weather.js', import.meta.url), 'utf8').replace('export function refreshWeatherCard', 'function refreshWeatherCard');
function setup() {
  const nodes = new Map();
  const get = id => {
    if (!nodes.has(id)) nodes.set(id, {textContent: '', innerHTML: '', dataset: {}, querySelector: () => get('forecast-days')});
    return nodes.get(id);
  };
  const context = vm.createContext({document: {getElementById: get, addEventListener() {}}, addEventListener() {}, window: {}, Intl});
  vm.runInContext(source, context);
  return {context, get};
}

test('UV categories handle each boundary, zero and missing data', () => {
  const {context, get} = setup();
  for (const [value, level, text] of [[0,'low','0.0 · Low'], [2.9,'low','2.9 · Low'], [3,'moderate','3.0 · Moderate'], [5.9,'moderate','5.9 · Moderate'], [6,'high','6.0 · High'], [7.9,'high','7.9 · High'], [8,'very-high','8.0 · Very high'], [10.9,'very-high','10.9 · Very high'], [11,'extreme','11.0 · Extreme'], [15,'extreme','15.0 · Extreme'], [null,'unavailable','—'], [undefined,'unavailable','—'], [-1,'unavailable','—']]) {
    context.value = value; vm.runInContext('renderUv(value)', context);
    assert.equal(get('weather-uv').dataset.level, level);
    assert.equal(get('weather-uv').textContent, text);
  }
});

function forecast(hour = '2026-11-01T23:45') {
  return {
    current: {time: hour, temperature_2m: 28, weather_code: 0, is_day: 0},
    daily: {time: Array.from({length:8},(_,i)=>`2026-11-${String(i+1).padStart(2,'0')}`), uv_index_max: [12]},
    hourly: {
      time: Array.from({length:48}, (_,i)=>new Date(Date.UTC(2026,10,1,i)).toISOString().slice(0,16)),
      uv_index: Array.from({length:48}, (_,i)=>i === 23 ? 0 : 4.2),
    },
  };
}

test('hourly UV uses the location’s hour, includes midnight and clears on failure', () => {
  const {context, get} = setup();
  context.data = forecast();
  vm.runInContext('renderWeather(data)', context);
  assert.equal(get('weather-uv').textContent, '0.0 · Low');
  assert.equal(get('weather-uv-time').textContent, '23:00 · this hour');
  const chart = get('weather-uv-hours').innerHTML;
  assert.equal((chart.match(/role="listitem"/g) || []).length, 12);
  assert.match(chart, /2026-11-02T00:00/);
  assert.match(chart, /\+1 day/);
  assert.match(chart, /aria-current="true"/);
  assert.match(chart, /UV 4.2, Moderate/);
  vm.runInContext('showWeatherUnavailable()', context);
  assert.equal(get('weather-uv').textContent, '—');
  assert.equal(get('weather-uv').dataset.level, 'unavailable');
  assert.equal(get('weather-uv-hours').textContent, 'Hourly UV forecast unavailable');
});

test('missing hourly UV does not hide the rest of the forecast or use daily peak', () => {
  const {context, get} = setup();
  context.data = forecast('2026-11-01T15:30');
  vm.runInContext('renderWeather(data)', context);
  assert.equal(get('weather-uv').textContent, '4.2 · Moderate');
  context.data.hourly.uv_index = null;
  vm.runInContext('renderWeather(data)', context);
  assert.equal(get('weather-uv').textContent, '—');
  assert.equal(get('kish-weather-status').textContent, 'Live forecast');
  assert.match(get('kish-weather-temperature').innerHTML, /28/);
  context.data.hourly = {time: ['2026-10-31T15:00'], uv_index: [10]};
  vm.runInContext('renderWeather(data)', context);
  assert.equal(get('weather-uv').textContent, '—');
});
