import { cfg } from './sync.js';
import { uuid } from './db.js';

const hdr = () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.token}` });

export async function api(path, opts = {}) {
  const r = await fetch(`${cfg.url}${path}`, { ...opts, headers: { ...hdr(), ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

/** Direct (online) event post used by caregiver screens. Returns the per-event result string. */
export async function postEvent(entity, payload) {
  const event_id = uuid();
  const { results } = await api('/v1/sync/events', { method: 'POST', body: JSON.stringify({ events: [{ event_id, entity, payload }] }) });
  return results[event_id];
}

export const getMe = () => api('/v1/me');
