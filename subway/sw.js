// Keeps the app working underground: network first, saved copy when there is no signal.
const C = 'subway-v3', F = ['./', 'index.html', 'app.css', 'planner.js', 'map.js', 'live.js', 'app.js', 'data.json', 'icon.png', 'manifest.webmanifest'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(F))); });
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  const save = caches.match(e.request, { ignoreSearch: true });
  const net = fetch(e.request).then(r => { if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); } return r; });
  const slow = new Promise(r => setTimeout(r, 2500)).then(() => save).then(r => r || net);
  net.catch(() => {});
  e.respondWith(Promise.race([net, slow]).catch(() => save.then(r => r || Response.error())));
});
