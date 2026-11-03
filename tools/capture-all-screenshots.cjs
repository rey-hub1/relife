#!/usr/bin/env node
const puppeteer = require('puppeteer-core');
const path = require('path');
const { execSync } = require('child_process');
const fs = require('fs');

const mediaDir = path.join(__dirname, '../docs/media');
if (!fs.existsSync(mediaDir)) {
  fs.mkdirSync(mediaDir, { recursive: true });
}

const workspaces = [
  { id: 'dashboard', hash: '#dashboard', waitSelector: '#dashRoot, .dashboard-grid, .overview-container, body', name: 'Overview Dashboard' },
  { id: 'focus', hash: '#focus', waitSelector: '#clock', name: 'Focus Workstation' },
  { id: 'finance', hash: '#finance', iframeSelector: 'iframe#finance', name: 'Finance Ledger' },
  { id: 'task', hash: '#task', iframeSelector: 'iframe#task', name: 'Task Manager' },
  { id: 'kanban', hash: '#kanban', iframeSelector: 'iframe#kanban', name: 'Kanban Board' },
  { id: 'goals', hash: '#goals', iframeSelector: 'iframe#goals', name: 'Growth & Goals' },
  { id: 'calendar', hash: '#calendar', iframeSelector: 'iframe#calendar', name: 'Calendar' },
  { id: 'assistant', hash: '#assistant', iframeSelector: 'iframe#assistant', name: 'AI Assistant' },
  { id: 'films', hash: '#films', iframeSelector: 'iframe#films', name: 'Films Journal' },
  { id: 'notes', hash: '#notes', iframeSelector: 'iframe#notes', name: 'Notes' }
];

async function capture() {
  console.log('Launching browser...');
  const browser = await puppeteer.launch({
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--window-size=1440,900']
  });

  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });

  // 1. Sign in
  console.log('Signing in...');
  await page.goto('http://localhost:8000/login.php', { waitUntil: 'networkidle2' });
  await page.type('input[name="username"]', 'admin');
  await page.type('input[name="password"]', 'admin12345678');
  await Promise.all([
    page.waitForNavigation({ waitUntil: 'networkidle2' }),
    page.click('button[type="submit"]')
  ]);

  console.log('Login successful! Current URL:', page.url());

  // 2. Loop through each workspace
  for (const ws of workspaces) {
    console.log(`Navigating to ${ws.name} (${ws.hash})...`);
    await page.evaluate((hash) => {
      location.hash = hash;
    }, ws.hash);

    // Wait for the app-loading overlay to disappear if present
    await page.waitForFunction(() => {
      const loading = document.getElementById('appLoading');
      return !loading || loading.hidden || loading.style.display === 'none';
    }, { timeout: 10000 }).catch(() => {});

    // If it's an iframe app, wait for iframe contentDocument to be ready
    if (ws.iframeSelector) {
      await page.waitForFunction((sel) => {
        const frame = document.querySelector(sel);
        return frame && frame.contentDocument && frame.contentDocument.readyState === 'complete';
      }, { timeout: 10000 }, ws.iframeSelector).catch(() => {});
    }

    // Additional settling delay for CSS animations/LetterGlitch/charts
    await new Promise((r) => setTimeout(r, 2000));

    const pngPath = path.join(mediaDir, `${ws.id}.png`);
    const webpPath = path.join(mediaDir, `${ws.id}.webp`);

    console.log(`Capturing screenshot for ${ws.id}...`);
    await page.screenshot({ path: pngPath });

    // Generate webp version using cwebp
    try {
      execSync(`cwebp -q 85 "${pngPath}" -o "${webpPath}"`);
      console.log(`Saved ${ws.id}.png and ${ws.id}.webp`);
    } catch (e) {
      console.log(`Saved ${ws.id}.png (cwebp failed: ${e.message})`);
    }
  }

  await browser.close();
  console.log('All screenshots captured successfully!');
}

capture().catch((err) => {
  console.error('Capture error:', err);
  process.exit(1);
});
