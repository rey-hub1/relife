import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { query } from './db.js';
import { secretOpen, secretSeal } from './notion.js';
import { authMiddleware, requireAuth, requireCsrf } from './auth.js';
import { authRouter } from './routes/auth.js';
import { stateRouter } from './routes/state.js';
import { weatherRouter } from './routes/weather.js';
import { credentialsRouter } from './routes/credentials.js';
import { usersRouter } from './routes/users.js';
import { habittifyRouter } from './routes/habittify.js';
import { kanbanRouter } from './routes/kanban.js';
import { obligationsRouter } from './routes/obligations.js';
import { attachmentsRouter } from './routes/attachments.js';
import { apiRouter } from './routes/api.js';
import { assistantRouter } from './routes/assistant.js';
import { notionRouter } from './routes/notion.js';
import { creditRouter } from './routes/credit.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');
const publicHtml = path.resolve(projectRoot, 'public_html');

const app = express();

// Security headers matching PHP server.php
app.use((req, res, next) => {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: https://image.tmdb.org; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'"
  );
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  next();
});

// Middleware
app.use(express.urlencoded({ extended: true, limit: '5mb' }));
app.use(express.json({ limit: '10mb' }));
app.use(cookieParser());
app.use(authMiddleware);

// Public Auth routes
app.use(authRouter);

// Protected App Endpoints
app.use(stateRouter);
const tmdbStateKey = 'private_tmdb_secret_v1';
async function tmdbKey(userId) {
  const result = await query('SELECT state_value FROM app_state WHERE user_id = $1 AND state_key = $2', [userId, tmdbStateKey]);
  const saved = result.rows[0]?.state_value;
  return (saved && secretOpen(saved, `lifeos-assistant|${userId}|tmdb`)) || process.env.RELIFE_TMDB_API_KEY || process.env.LIFEOS_TMDB_API_KEY || '';
}
app.get('/films-settings.php', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try { res.json({ hasKey: !!(await tmdbKey(req.user.id)) }); }
  catch { res.status(503).json({ error: 'Unable to read TMDB settings.' }); }
});
app.post('/films-settings.php', requireAuth, requireCsrf, async (req, res) => {
  res.setHeader('Cache-Control', 'private, no-store');
  const key = typeof req.body?.key === 'string' ? req.body.key.trim() : '';
  if (!key || key.length > 500) return res.status(400).json({ error: 'Enter a valid TMDB API key.' });
  try {
    const sealed = secretSeal(key, `lifeos-assistant|${req.user.id}|tmdb`);
    await query('INSERT INTO app_state (user_id, state_key, state_value) VALUES ($1, $2, $3) ON CONFLICT (user_id, state_key) DO UPDATE SET state_value = EXCLUDED.state_value', [req.user.id, tmdbStateKey, sealed]);
    res.json({ hasKey: true });
  } catch { res.status(503).json({ error: 'Unable to save TMDB settings.' }); }
});
app.get('/films.php', requireAuth, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const query = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const id = typeof req.query.id === 'string' ? req.query.id : '';
  if (id ? !/^[1-9][0-9]{0,9}$/.test(id) : (!query || query.length > 150)) return res.status(400).json({ error: 'Masukkan judul atau ID film yang valid.' });
  let key;
  try { key = await tmdbKey(req.user.id); } catch { return res.status(503).json({ error: 'Pengaturan TMDB tidak tersedia.' }); }
  if (!key) return res.status(503).json({ error: 'API key TMDB belum disetel di server. Film tetap bisa ditambahkan secara manual.' });
  try {
    const params = new URLSearchParams(id ? { api_key: key } : { api_key: key, query, include_adult: 'false' });
    const response = await fetch(`https://api.themoviedb.org/3${id ? `/movie/${id}` : '/search/movie'}?${params}`, { signal: AbortSignal.timeout(12000), redirect: 'error' });
    const data = await response.json();
    const valid = f => f && Number.isInteger(f.id) && typeof f.title === 'string';
    if (!response.ok || (id ? !valid(data) : !Array.isArray(data.results))) throw new Error('TMDB unavailable');
    const image = value => typeof value === 'string' && /^\/[a-zA-Z0-9_-]+\.(jpg|png)$/.test(value) ? value : null;
    const normalize = f => ({ id: f.id, title: f.title, year: String(f.release_date || '').slice(0, 4), releaseDate: String(f.release_date || ''), poster: image(f.poster_path), backdrop: image(f.backdrop_path), overview: String(f.overview || ''), genreIds: (Array.isArray(f.genres) ? f.genres.map(g => g.id) : Array.isArray(f.genre_ids) ? f.genre_ids : []).filter(Number.isInteger), voteAverage: typeof f.vote_average === 'number' ? f.vote_average : null, voteCount: Number.isInteger(f.vote_count) ? f.vote_count : 0 });
    res.json(id ? { film: normalize(data) } : { results: data.results.slice(0, 20).filter(valid).map(normalize) });
  } catch { res.status(502).json({ error: 'Pencarian TMDB gagal. Periksa key dan koneksi server.' }); }
});
app.use(weatherRouter);
app.use(credentialsRouter);
app.use(usersRouter);
app.use(habittifyRouter);
app.use(kanbanRouter);
app.use(obligationsRouter);
app.use(attachmentsRouter);
app.use('/api/v1', apiRouter);
app.use(assistantRouter);
app.use(notionRouter);
app.use(creditRouter);

// Public branding is needed by the sign-in page and install prompts.
app.get(['/manifest.webmanifest', '/assets/img/relife-re.png', '/assets/img/relife-re-icon-180.png', '/assets/img/relife-re-icon-192.png', '/assets/img/relife-re-icon-512.png'], (req, res) => {
  res.sendFile(path.join(publicHtml, req.path));
});

// Require auth for public_html static files & shell
app.use(requireAuth);

// Static files from public_html
app.use(
  express.static(publicHtml, {
    index: ['index.html'],
    maxAge: '0',
    setHeaders: (res, filePath) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  })
);

// Fallback 404
app.use((req, res) => {
  res.status(404).send('Not found');
});

// Start listening only when executed directly (e.g. `node src/server.js` or `npm start`)
const isDirectExecution = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectExecution) {
  app.listen(config.port, () => {
    console.log(`✓ ReLife (Node.js) running at http://localhost:${config.port}`);
  });
}

export default app;
