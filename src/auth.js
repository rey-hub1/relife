import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { query } from './db.js';
import { config } from './config.js';

const COOKIE_NAME = 'edi_life_os';
const LOGIN_MAX_FAILURES = 5;
const LOGIN_WINDOW_SECONDS = 900;

export function getClientIp(req) {
  if (config.trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) {
      const parts = forwarded.split(',').map((p) => p.trim());
      const last = parts[parts.length - 1];
      if (last) return last;
    }
  }
  return req.socket.remoteAddress || '';
}

export function signData(data) {
  const json = JSON.stringify(data);
  const base64 = Buffer.from(json).toString('base64url');
  const signature = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(base64)
    .digest('base64url');
  return `${base64}.${signature}`;
}

export function verifyData(signedStr) {
  if (!signedStr || typeof signedStr !== 'string') return null;
  const parts = signedStr.split('.');
  if (parts.length !== 2) return null;
  const [base64, signature] = parts;
  const expectedSignature = crypto
    .createHmac('sha256', config.sessionSecret)
    .update(base64)
    .digest('base64url');
  if (
    signature.length !== expectedSignature.length ||
    !crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSignature))
  ) {
    return null;
  }
  try {
    const json = Buffer.from(base64, 'base64url').toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function credentialFingerprint(username, passwordHash) {
  return crypto
    .createHash('sha256')
    .update(`${username}\0${passwordHash}`)
    .digest('hex');
}

export async function login(username, password, clientIp) {
  const throttleKey = crypto.createHash('sha256').update(clientIp).digest('hex');
  const now = Math.floor(Date.now() / 1000);

  // Check throttle
  const throttleRes = await query(
    'SELECT failures, first_failure_at FROM login_throttle WHERE throttle_key = $1',
    [throttleKey]
  );
  if (throttleRes.rows.length > 0) {
    const row = throttleRes.rows[0];
    if (row.failures >= LOGIN_MAX_FAILURES) {
      const remaining = row.first_failure_at + LOGIN_WINDOW_SECONDS - now;
      if (remaining > 0) {
        const error = new Error('Too many sign-in attempts.');
        error.retryAfter = remaining;
        error.throttled = true;
        throw error;
      }
    }
  }

  // Lookup user
  const userRes = await query(
    'SELECT id, username, password_hash, role, active FROM app_users WHERE username = $1',
    [username]
  );
  const user = userRes.rows[0];
  const dummyHash = '$2y$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2uheWG/igi';
  const targetHash = user?.password_hash || dummyHash;

  const valid = await bcrypt.compare(password, targetHash);
  if (!user || !user.active || user.username !== username || !valid) {
    // Record login failure
    await query(
      `INSERT INTO login_throttle (throttle_key, failures, first_failure_at) VALUES ($1, 1, $2)
       ON CONFLICT (throttle_key) DO UPDATE SET
         failures = CASE WHEN ($3 - login_throttle.first_failure_at >= $4) THEN 1 ELSE login_throttle.failures + 1 END,
         first_failure_at = CASE WHEN ($5 - login_throttle.first_failure_at >= $6) THEN $7 ELSE login_throttle.first_failure_at END`,
      [throttleKey, now, now, LOGIN_WINDOW_SECONDS, now, LOGIN_WINDOW_SECONDS, now]
    );
    return null;
  }

  // Clear throttle
  await query('DELETE FROM login_throttle WHERE throttle_key = $1', [throttleKey]);

  const csrf = crypto.randomBytes(32).toString('hex');
  const fingerprint = credentialFingerprint(user.username, user.password_hash);

  return {
    user: {
      id: user.id,
      username: user.username,
      role: user.role,
    },
    csrf,
    token: signData({
      userId: user.id,
      username: user.username,
      fingerprint,
      csrf,
    }),
  };
}

export function setSessionCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
}

export function clearSessionCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
}

export async function authMiddleware(req, res, next) {
  const cookie = req.cookies?.[COOKIE_NAME];
  const session = verifyData(cookie);

  if (session && session.userId) {
    try {
      const userRes = await query(
        'SELECT id, username, password_hash, role, active FROM app_users WHERE id = $1',
        [session.userId]
      );
      const user = userRes.rows[0];
      if (user && user.active) {
        const fp = credentialFingerprint(user.username, user.password_hash);
        if (crypto.timingSafeEqual(Buffer.from(fp), Buffer.from(session.fingerprint))) {
          req.user = {
            id: user.id,
            username: user.username,
            role: user.role,
          };
          req.csrf = session.csrf;
          return next();
        }
      }
    } catch (err) {
      console.error('Auth verification error:', err);
    }
  }

  req.user = null;
  req.csrf = null;
  next();
}

export function requireAuth(req, res, next) {
  if (req.user) {
    return next();
  }

  const accept = req.headers['accept'] || '';
  const uri = req.originalUrl || req.url;

  if (
    accept.includes('application/json') ||
    uri.includes('/api') ||
    uri.includes('/state.php') ||
    uri.includes('/credentials.php') ||
    uri.includes('/habittify/api.php')
  ) {
    return res.status(401).json({ error: 'Authentication required.' });
  }

  const redirect = encodeURIComponent(uri || '/');
  return res.redirect(`/login.php?redirect=${redirect}`);
}

export function requireCsrf(req, res, next) {
  const clientToken = req.headers['x-csrf-token'];
  if (
    !req.csrf ||
    !clientToken ||
    clientToken.length !== req.csrf.length ||
    !crypto.timingSafeEqual(Buffer.from(clientToken), Buffer.from(req.csrf))
  ) {
    return res.status(403).json({ error: 'Invalid request token. Reload the page.' });
  }
  next();
}
