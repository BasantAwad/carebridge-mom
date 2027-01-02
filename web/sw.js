// App-shell cache: the UI opens with no network. API calls are NEVER cached (health data freshness).
const CACHE = 'cbm-shell-v14';
// Her own choices, kept across shell upgrades: the morning line's on/off lives here so a pushed greeting can be
// stopped on the phone itself, without waiting for the server to hear about it.
const PREFS = 'cbm-prefs';
const SHELL = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'thresholds.default.json', 'greetings.json', 'drug_catalog.json', 'config.json',
  'src/app.js', 'src/api.js', 'src/appearance.js', 'src/alarm.js', 'src/alarm-logic.js', 'src/audio.js', 'src/catalog.js',
  'src/dom.js', 'src/icons.js', 'src/theme.js', 'src/ui-logic.js', 'src/caregiver.js', 'src/db.js', 'src/guard.js', 'src/i18n.js', 'src/push.js',
  'src/greeting.js', 'src/greeting-logic.js',
  'src/speech.js', 'src/sync.js', 'src/thresholds.js', 'src/util.js', 'src/chart.js', 'src/rejected.js', 'src/diagnostics.js', 'src/drugs.js', 'src/readings.js',
  'src/caregiver-phone.js', 'src/photo.js', 'src/voice.js', 'src/build.js', 'src/build-info.js', 'src/reading-input.js', 'src/chat.js', 'src/chat-logic.js'];

self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== PREFS).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // backend calls go straight to network
  // config.json carries the emergency number and is written at deploy time (ADR-010): a cached copy would keep an
  // old number for as long as the shell cache lives, so it is network first, with the cached copy only offline.
  if (u.pathname.endsWith('/config.json')) { e.respondWith(fetch(e.request).catch(() => caches.match(e.request))); return; }
  e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request)));
});

// Web Push (reminders). Payload is generic text only; iOS requires every push to show a notification.
// A dose alarm (payload.alarm) also asks the OS to keep the notification on screen and to vibrate where that is
// supported. A web page cannot choose the notification sound: the phone plays its own, and silent mode still wins.
const ALARM_VIBRATE = [500, 200, 500, 200, 500, 200, 900];

/** Has she switched the morning line off on this phone? The page mirrors the switch into this cache, because a
 *  service worker cannot read localStorage; the server learns the same thing from the queued preference. */
async function greetingMuted() {
  try { return !!(await (await caches.open(PREFS)).match('greeting-off')); } catch { return false; }
}

self.addEventListener('push', e => {
  let d = { title: 'رعاية ماما', body: '' };
  try { d = { ...d, ...e.data.json() }; } catch { /* keep defaults */ }
  // The morning line (backend/app/push.py::send_greeting). The plainest notification there is: no tag (iOS ignores
  // replacement anyway, and a greeting is never urgent), no renotify, no requireInteraction, no vibration, and an
  // empty body. It is a note from her daughter, not something to answer.
  if (d.kind === 'greeting') {
    e.waitUntil(greetingMuted().then(muted => muted ? undefined : self.registration.showNotification(d.title, {
      body: d.body, dir: 'rtl', lang: 'ar-EG', data: { url: d.url || './' },
    })));
    return;
  }
  const alarm = !!d.alarm;
  const opts = {
    body: d.body, dir: 'rtl', lang: 'ar-EG', tag: alarm ? 'cbm-alarm' : 'cbm-reminder', renotify: true,
    silent: false, data: { url: d.url || './', alarm },
  };
  if (alarm) { opts.requireInteraction = true; opts.vibrate = ALARM_VIBRATE; }
  e.waitUntil(Promise.all([
    self.registration.showNotification(d.title, opts),
    // If the app is already open somewhere, ring inside it too: a notification alone is what she misses.
    alarm ? self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then(cs => cs.forEach(c => c.postMessage({ type: 'cbm-dose-alarm' }))) : Promise.resolve(),
  ]));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = e.notification.data?.url || './', alarm = !!e.notification.data?.alarm;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const open = cs[0];
    if (open) { if (alarm) open.postMessage({ type: 'cbm-dose-alarm' }); return open.focus(); }
    return self.clients.openWindow(url);
  }));
});
