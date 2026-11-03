process.env.NODE_ENV = 'test';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import app from '../src/server.js';
import { pool } from '../src/db.js';

let server;
let baseUrl;

test.before(async () => {
  await new Promise((resolve) => {
    server = http.createServer(app).listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });
});

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

test('Security headers are present', async () => {
  const res = await fetch(`${baseUrl}/login.php`);
  assert.equal(res.status, 200);
  assert.ok(res.headers.get('content-security-policy'));
  assert.equal(res.headers.get('x-frame-options'), 'SAMEORIGIN');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('Unauthenticated access redirects or returns 401', async () => {
  const rootRes = await fetch(`${baseUrl}/`, { redirect: 'manual' });
  assert.equal(rootRes.status, 302);
  assert.ok(rootRes.headers.get('location').includes('/login.php'));

  const stateRes = await fetch(`${baseUrl}/state.php`);
  assert.equal(stateRes.status, 401);
});

test('Full authentication flow and state operations', async () => {
  // 1. Login
  const loginRes = await fetch(`${baseUrl}/login.php`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'username=admin&password=admin12345678&redirect=/',
    redirect: 'manual',
  });
  assert.equal(loginRes.status, 302);
  const cookie = loginRes.headers.get('set-cookie');
  assert.ok(cookie && cookie.includes('edi_life_os='));

  // 2. State GET
  const stateRes = await fetch(`${baseUrl}/state.php`, {
    headers: { Cookie: cookie },
  });
  assert.equal(stateRes.status, 200);
  const stateData = await stateRes.json();
  assert.ok(stateData.csrf);
  assert.equal(stateData.user_id, 1);
  assert.ok(stateData.data);
  assert.ok(stateData.revisions);

  // 3. State PUT CAS
  const currentTheme = stateData.data.edi_os_theme || 'dark';
  const currentRev = stateData.revisions.edi_os_theme || null;
  const newTheme = 'light';

  const putRes = await fetch(`${baseUrl}/state.php`, {
    method: 'PUT',
    headers: {
      Cookie: cookie,
      'Content-Type': 'application/json',
      'X-CSRF-Token': stateData.csrf,
    },
    body: JSON.stringify({
      key: 'edi_os_theme',
      value: newTheme,
      revision: currentRev,
    }),
  });
  assert.equal(putRes.status, 200);
  const putResult = await putRes.json();
  assert.equal(putResult.ok, true);
  assert.ok(putResult.revision);

  // Revert back
  await fetch(`${baseUrl}/state.php`, {
    method: 'PUT',
    headers: {
      Cookie: cookie,
      'Content-Type': 'application/json',
      'X-CSRF-Token': stateData.csrf,
    },
    body: JSON.stringify({
      key: 'edi_os_theme',
      value: currentTheme,
      revision: putResult.revision,
    }),
  });

  // 4. Dashboard API
  const dashRes = await fetch(`${baseUrl}/api/v1/dashboard`, {
    headers: { Cookie: cookie },
  });
  assert.equal(dashRes.status, 200);
  const dash = await dashRes.json();
  assert.ok(dash.goals);
  assert.ok(dash.tasks);
  assert.ok(dash.habits);
  assert.ok(dash.finance);

  // 5. Credentials API
  const credRes = await fetch(`${baseUrl}/credentials.php`, {
    headers: { Cookie: cookie },
  });
  assert.equal(credRes.status, 200);
  const creds = await credRes.json();
  assert.equal(creds.username, 'admin');

  // 6. Habittify API
  const habRes = await fetch(`${baseUrl}/habittify/api.php?route=habits`, {
    headers: { Cookie: cookie },
  });
  assert.equal(habRes.status, 200);
  const habData = await habRes.json();
  assert.ok(Array.isArray(habData.habits));
});
