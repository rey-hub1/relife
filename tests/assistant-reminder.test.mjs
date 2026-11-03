import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mountDueAlerts } from '../public_html/assets/due-alerts.js';

test('an open shell syncs a Jev task and delivers its due notification once', async () => {
  const fixture = fileURLToPath(new URL('./fixtures/jev-timed-task.php', import.meta.url));
  const { state } = JSON.parse(execFileSync('php', [fixture], { encoding: 'utf8' }));
  let now = new Date('2027-01-07T15:29:00').getTime();
  let cached = { boards: [] };
  let syncs = 0;
  const timers = new Map();
  const shown = new Map([['lifeos-due-notifications', 'true']]);
  const notifications = [];
  class Element {
    constructor() { this.classList = { toggle() {} }; this.count = {}; }
    setAttribute() {} addEventListener() {} before() {} append() {} after() {}
    querySelector() { return this.count; }
  }
  const originals = { window: globalThis.window, document: globalThis.document, appStorage: globalThis.appStorage, localStorage: globalThis.localStorage, Notification: globalThis.Notification, addEventListener: globalThis.addEventListener, fetch: globalThis.fetch, setInterval: globalThis.setInterval, now: Date.now };
  try {
    globalThis.window = {};
    globalThis.document = { createElement: () => new Element(), getElementById: () => new Element(), querySelector: () => null, body: new Element(), addEventListener() {} };
    globalThis.appStorage = { getItem: key => key === 'kanban_boards_v1' ? JSON.stringify(cached) : null, async sync() { syncs++; cached = state; } };
    globalThis.localStorage = { getItem: key => shown.get(key) ?? null, setItem: (key, value) => shown.set(key, value) };
    globalThis.Notification = class { static permission = 'granted'; constructor(title) { notifications.push(title); } };
    window.Notification = Notification;
    globalThis.addEventListener = () => {};
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ data: { occurrences: [] } }) });
    globalThis.setInterval = (fn, ms) => { timers.set(ms, fn); };
    Date.now = () => now;
    mountDueAlerts({ esc: String, openItem() {} });
    await timers.get(30000)();
    assert.equal(syncs, 1);
    assert.deepEqual(notifications, []);
    now = new Date('2027-01-07T15:30:00').getTime();
    await timers.get(30000)();
    await timers.get(30000)();
    assert.deepEqual(notifications, ['Due now: Bayar wifi']);
  } finally {
    Object.assign(globalThis, { window: originals.window, document: originals.document, appStorage: originals.appStorage, localStorage: originals.localStorage, Notification: originals.Notification, addEventListener: originals.addEventListener, fetch: originals.fetch, setInterval: originals.setInterval });
    Date.now = originals.now;
  }
});
