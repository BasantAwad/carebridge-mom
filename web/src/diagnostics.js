// Read-only status screen: helps the family tell "app is fine" from "phone can't reach the server" without a developer.
import { T } from './i18n.js';
import { btn, h } from './dom.js';
import { all } from './db.js';
import { cfg } from './sync.js';
import { ageText } from './ui-logic.js';
import { audioReady } from './audio.js';

async function pushState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return T.pushNA;
  try { const reg = await navigator.serviceWorker.ready; return (await reg.pushManager.getSubscription()) ? T.pushOn : T.pushOff; } catch { return T.pushNA; }
}

async function serverState() {
  if (!cfg.url) return T.down;
  try { const r = await fetch(`${cfg.url}/healthz`, { cache: 'no-store' }); return r.ok ? T.ok : T.down; } catch { return T.down; }
}

export async function diagnosticsScreen({ show, back }) {
  const rows = [[T.diagServer, await serverState()],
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
    btn(T.retry, () => diagnosticsScreen({ show, back }), 'ghost'), btn(T.back, back));
}
