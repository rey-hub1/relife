import express from 'express';
import { login, setSessionCookie, clearSessionCookie, getClientIp } from '../auth.js';

export const authRouter = express.Router();

function sanitizeRedirect(url) {
  if (!url || typeof url !== 'string') return '/';
  // Disallow protocol relative URLs, backslashes, whitespace
  if (/^[/\\\\]/.test(url) && !/^\/[^/\\\x00-\x20\x7f]/.test(url) && url !== '/') {
    return '/';
  }
  if (!url.startsWith('/') || url.startsWith('//') || url.includes('\\')) {
    return '/';
  }
  return url;
}

const LOGIN_HTML = (error = '', redirect = '/') => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sign in · ReLife (Node.js)</title>
<link rel="icon" type="image/png" href="/assets/img/relife-re-icon-192.png">
<link rel="apple-touch-icon" href="/assets/img/relife-re-icon-180.png">
<style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#111827;color:#f8fafc}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(circle at 20% 10%,#26314d,#111827 55%)}
main{width:min(100%,420px);padding:34px;border:1px solid #334155;border-radius:22px;background:#172033ef;box-shadow:0 24px 80px #0006}
h1{margin:0 0 8px;font-size:28px}
label{display:block;margin:16px 0 7px;color:#cbd5e1}
input{width:100%;border:1px solid #475569;border-radius:11px;background:#0f172a;color:#fff;padding:13px;font-size:16px}
button{width:100%;margin-top:24px;border:0;border-radius:11px;padding:13px;background:#8b5cf6;color:#fff;font-weight:700;font-size:16px;cursor:pointer}
button:hover{background:#7c3aed}
.error{padding:10px 12px;border-radius:10px;background:#7f1d1d;color:#fecaca;margin-bottom:16px}
.brand{display:block;width:72px;height:45px;margin:0 auto 20px;background:#f8fafc;-webkit-mask:url("/assets/img/relife-re.png") center / contain no-repeat;mask:url("/assets/img/relife-re.png") center / contain no-repeat}
.text-center{text-align:center;margin:auto;display:block;}
</style>
</head>
<body>
<main>
<span class="brand" role="img" aria-label="ReLife"></span>
<h1 class="text-center">Welcome</h1>
${error ? `<div class="error" role="alert">${error}</div>` : ''}
<form method="post" action="/login.php">
  <input type="hidden" name="redirect" value="${redirect}">
  <label for="username">Username</label>
  <input id="username" name="username" autocomplete="username" required autofocus>
  <label for="password">Password</label>
  <input id="password" type="password" name="password" autocomplete="current-password" required>
  <button type="submit">Sign in</button>
</form>
</main>
<script>try{for(const k of Object.keys(localStorage))if(k.startsWith('lifeos_state_cache'))localStorage.removeItem(k)}catch{}</script>
</body>
</html>`;

authRouter.get('/login.php', (req, res) => {
  const redirect = sanitizeRedirect(req.query.redirect);
  if (req.user) {
    return res.redirect(redirect);
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(LOGIN_HTML('', redirect));
});

authRouter.post('/login.php', async (req, res) => {
  const username = (req.body.username || '').toString().trim();
  const password = (req.body.password || '').toString();
  const redirect = sanitizeRedirect(req.body.redirect || req.query.redirect);

  try {
    const clientIp = getClientIp(req);
    const result = await login(username, password, clientIp);
    if (result) {
      setSessionCookie(res, result.token);
      if (req.headers['accept']?.includes('application/json')) {
        return res.json({ ok: true, user: result.user, csrf: result.csrf });
      }
      return res.redirect(redirect);
    }

    if (req.headers['accept']?.includes('application/json')) {
      return res.status(401).json({ error: 'Incorrect username or password.' });
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.status(401).send(LOGIN_HTML('Incorrect username or password.', redirect));
  } catch (err) {
    if (err.throttled) {
      res.setHeader('Retry-After', err.retryAfter);
      const minutes = Math.max(1, Math.ceil(err.retryAfter / 60));
      const msg = `Too many sign-in attempts. Try again in ${minutes} minute(s).`;
      if (req.headers['accept']?.includes('application/json')) {
        return res.status(429).json({ error: msg });
      }
      return res.status(429).send(LOGIN_HTML(msg, redirect));
    }

    console.error('Login error:', err);
    if (req.headers['accept']?.includes('application/json')) {
      return res.status(500).json({ error: 'Database setup or connection error.' });
    }
    return res.status(500).send(LOGIN_HTML('Database setup or connection error.', redirect));
  }
});

authRouter.all('/logout.php', (req, res) => {
  clearSessionCookie(res);
  if (req.headers['accept']?.includes('application/json')) {
    return res.json({ ok: true });
  }
  res.redirect('/login.php');
});
