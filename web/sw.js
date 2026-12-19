// App-shell cache: the UI opens with no network. API calls are NEVER cached (health data freshness).
const CACHE = 'cbm-shell-v1';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'thresholds.default.json',
  'src/app.js', 'src/db.js', 'src/guard.js', 'src/i18n.js', 'src/sync.js', 'src/thresholds.js'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // backend calls go straight to network
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});
