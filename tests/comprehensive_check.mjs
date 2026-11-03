import http from 'node:http';
import app from '../src/server.js';
import { pool } from '../src/db.js';

process.env.NODE_ENV = 'test';

const server = http.createServer(app);

server.listen(0, '127.0.0.1', async () => {
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`Testing server at ${baseUrl}`);

  let errors = [];

  try {
    // 1. Login to get cookie
    const loginRes = await fetch(`${baseUrl}/login.php`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=admin&password=admin12345678&redirect=/',
      redirect: 'manual',
    });
    const cookie = loginRes.headers.get('set-cookie');
    if (!cookie) throw new Error('Failed to obtain auth cookie on login');

    // 2. Fetch all iframe apps
    const apps = [
      'index.html',
      'finance/index.html',
      'habittify/index.html',
      'task/index.html',
      'kanban/index.html',
      'calendar/index.html',
      'goals/index.html',
      'notes/index.html',
      'notepad/index.html',
      'assistant/index.html',
      'settings/index.html',
    ];

    for (const appPath of apps) {
      const res = await fetch(`${baseUrl}/${appPath}`, { headers: { Cookie: cookie } });
      if (res.status !== 200) {
        errors.push(`App failed: ${appPath} returned status ${res.status}`);
      } else {
        console.log(`✓ App OK: ${appPath}`);
      }
    }

    // 3. Test API endpoints
    const apis = [
      ['GET', '/state.php'],
      ['GET', '/weather.php'],
      ['GET', '/credentials.php'],
      ['GET', '/users.php'],
      ['GET', '/habittify/api.php?route=habits'],
      ['GET', '/habittify/api.php?route=categories'],
      ['GET', '/habittify/api.php?route=logs&start=2026-01-01&end=2026-12-31'],
      ['GET', '/assistant.php?view=settings'],
      ['GET', '/assistant.php?view=threads'],
      ['GET', '/finance-obligations.php'],
      ['GET', '/attachments.php?board=test&card=test'],
      ['GET', '/api/v1/health'],
      ['GET', '/api/v1/dashboard'],
      ['GET', '/api/v1/goals'],
      ['GET', '/api/v1/tasks'],
      ['GET', '/api/v1/habits'],
      ['GET', '/api/v1/finance'],
      ['GET', '/api/v1/notes'],
    ];

    for (const [method, apiPath] of apis) {
      const res = await fetch(`${baseUrl}${apiPath}`, {
        method,
        headers: { Cookie: cookie },
      });
      if (res.status >= 400) {
        errors.push(`API failed: ${method} ${apiPath} returned status ${res.status}`);
      } else {
        console.log(`✓ API OK (${res.status}): ${method} ${apiPath}`);
      }
    }
  } catch (err) {
    errors.push(`Fatal error: ${err.message}`);
  } finally {
    server.close();
    await pool.end();

    if (errors.length > 0) {
      console.error('\n❌ Errors found:');
      for (const e of errors) console.error('  -', e);
      process.exit(1);
    } else {
      console.log('\n🎉 ALL CHECKS PASSED: No errors found across apps and APIs!');
      process.exit(0);
    }
  }
});
