// Makes the app installable. Nothing is cached: data and pages always come from the server,
// so an old copy can never hide a deploy or a signed-out session.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => new Response(
    '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>Offline</title><body style="font:16px system-ui;background:#141413;color:#faf9f5;display:grid;place-items:center;min-height:100vh;margin:0">'
    + '<p>You are offline. Reconnect and reload.</p>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  )));
});
