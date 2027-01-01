// App-shell cache: the UI opens with no network. API calls are NEVER cached (health data freshness).
const CACHE = 'cbm-shell-v8';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'thresholds.default.json', 'drug_catalog.json',
  'src/app.js', 'src/api.js', 'src/appearance.js', 'src/catalog.js', 'src/dom.js', 'src/icons.js', 'src/theme.js', 'src/ui-logic.js', 'src/caregiver.js', 'src/db.js', 'src/guard.js', 'src/i18n.js', 'src/push.js',
  'src/speech.js', 'src/sync.js', 'src/thresholds.js', 'src/util.js', 'src/chart.js', 'src/rejected.js', 'src/diagnostics.js', 'src/drugs.js', 'src/readings.js'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // backend calls go straight to network
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});

// Web Push (reminders). Payload is generic text only; iOS requires every push to show a notification.
self.addEventListener('push', e => {
  let d = { title: 'رعاية ماما', body: '' };
  try { d = { ...d, ...e.data.json() }; } catch { /* keep defaults */ }
  e.waitUntil(self.registration.showNotification(d.title, { body: d.body, dir: 'rtl', lang: 'ar-EG', tag: 'cbm-reminder', renotify: true, data: { url: d.url || './' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(cs => cs.length ? cs[0].focus() : self.clients.openWindow(e.notification.data?.url || './')));
});
