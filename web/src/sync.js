import { all, del, put } from './db.js';

export const cfg = {
  get url() { return (localStorage.getItem('cbm_url') || '').replace(/\/$/, ''); },
  get token() { return localStorage.getItem('cbm_token') || ''; },
  set(url, token) { localStorage.setItem('cbm_url', url); localStorage.setItem('cbm_token', token); },
};

const headers = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token}` });

/** Pushes the outbox. Network failure => keep everything and retry later. Server rejection => move to 'rejected' for UI. */
export async function flushOutbox() {
  if (!cfg.url || !cfg.token) return { sent: 0, pending: (await all('outbox')).length };
  const items = await all('outbox');
  if (!items.length) return { sent: 0, pending: 0 };
  let res;
  try {
    res = await fetch(`${cfg.url}/v1/sync/events`, {
      method: 'POST', headers: headers(),
      body: JSON.stringify({ events: items.slice(0, 200).map(i => ({ event_id: i.id, entity: i.entity, payload: i.payload })) }),
    });
  } catch { return { sent: 0, pending: items.length, offline: true }; }
  if (!res.ok) return { sent: 0, pending: items.length, status: res.status };
  const { results } = await res.json();
  let sent = 0;
  for (const it of items) {
    const r = results[it.id];
    if (!r) continue;
    if (r.startsWith('rejected')) await put('rejected', { ...it, reason: r });
    await del('outbox', it.id); sent++;
  }
  return { sent, pending: items.length - sent };
}

export async function pullDown() {
  if (!cfg.url || !cfg.token) return null;
  try {
    const [meds, scheds, logs] = await Promise.all(['medications', 'schedules', 'dose-logs?since_utc=' + encodeURIComponent(new Date(Date.now() - 3 * 864e5).toISOString())].map(p =>
      fetch(`${cfg.url}/v1/${p}`, { headers: headers() }).then(r => r.ok ? r.json() : Promise.reject(r.status))));
    for (const m of meds) await put('medications', { ...m, id: m.medication_id });
    for (const s of scheds) await put('schedules', { ...s, id: s.schedule_id });
    for (const l of logs) await put('dose_logs', { ...l, id: l.dose_log_id }); // server MISSED/other-device logs feed the double-dose guard
    try { localStorage.setItem('cbm_last_sync', new Date().toISOString()); } catch { /* storage unavailable */ }
    return { meds: meds.length, scheds: scheds.length, logs: logs.length };
  } catch { return null; }
}
