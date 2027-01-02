// Read-only status screen: helps the family tell "app is fine" from "phone can't reach the server" without a developer.
import { T } from './i18n.js';
import { btn, h, toast } from './dom.js';
import { all } from './db.js';
import { cfg } from './sync.js';
import { ageText } from './ui-logic.js';
import { audioReady } from './audio.js';
import { PREFS_CACHE } from './greeting.js';
import { buildCommit, buildDate, isDevBuild } from './build.js';

async function pushState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return T.pushNA;
  try { const reg = await navigator.serviceWorker.ready; return (await reg.pushManager.getSubscription()) ? T.pushOn : T.pushOff; } catch { return T.pushNA; }
}

async function serverState() {
  if (!cfg.url) return T.down;
  try { const r = await fetch(`${cfg.url}/healthz`, { cache: 'no-store' }); return r.ok ? T.ok : T.down; } catch { return T.down; }
}

/** Throw away the copy of the app on this phone and load it again (ADR-013). iOS gives her no way to clear a site's
 *  data, and a service worker that never sees a changed sw.js keeps serving the old shell. Her own data is untouched:
 *  readings, doses, photos and settings live in IndexedDB and localStorage, not in the caches; the one cache that is
 *  kept is the morning-line switch, so a cache wipe cannot silently turn a pushed line back on. */
async function updateApp() {
  if (!navigator.onLine) { toast(T.updateOffline, 6000); return; }
  try {
    const regs = (await navigator.serviceWorker?.getRegistrations?.()) || [];
    await Promise.all(regs.map(r => r.unregister()));
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== PREFS_CACHE).map(k => caches.delete(k)));
  } catch { /* fall through to the reload: worst case nothing changed */ }
  location.reload();
}

export async function diagnosticsScreen({ show, back }) {
  const rows = [
    // First two rows: "which build is this phone running" is the question a stale phone makes people ask.
    [T.diagBuild, isDevBuild() ? T.buildDev : buildCommit()],
    [T.diagBuilt, buildDate()],
    [T.diagServer, await serverState()],
    [T.diagRole, localStorage.getItem('cbm_role') || '—'],
    [T.diagLastSync, ageText(localStorage.getItem('cbm_last_sync'), Date.now(), T)],
    [T.diagOutbox, String((await all('outbox')).length)],
    [T.diagRejected, String((await all('rejected')).length)],
    [T.diagPush, await pushState()],
    // "needs one tap" is the honest state after a fresh load: browsers keep sound locked until she touches the app.
    [T.diagAlarm, audioReady() ? T.alarmReady : T.alarmNeedsTap]];
  try { const t = JSON.parse(localStorage.getItem('cbm_thr') || 'null'); if (t) rows.push([T.diagThr, t.clinician_signoff ? T.thrReviewed : T.thrUnreviewed]); } catch { /* ignore */ }
  show(h('h1', { textContent: T.diag }),
    h('table', {}, ...rows.map(([a, b]) => h('tr', {}, h('td', { textContent: a }), h('td', { textContent: b })))),
    h('p', { className: 'small-note', textContent: T.updateAppHint }),
    btn(T.updateApp, updateApp, 'ghost'),
    // "إعادة الفحص" and not "تحديث": next to «تحديث التطبيق» a second "update" button reads as the same thing
    btn(T.diagRefresh, () => diagnosticsScreen({ show, back }), 'ghost'), btn(T.back, back));
}
