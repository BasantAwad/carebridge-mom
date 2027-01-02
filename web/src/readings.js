// Reading back what was recorded. An alert says "open the app to review the reading", so the app needs a place
// to look: until now a measurement was written and never shown again to anyone.
import { T } from './i18n.js';
import { api } from './api.js';
import { h } from './dom.js';
import { photoMap, photoThumb, photoViewer } from './photo.js';

export const fetchReadings = (days = 7, limit = 30) => api(`/v1/measurements?days=${days}&limit=${limit}`);

const fmt = iso => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime())
    ? d.toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })
    : '—';
};

/** Newest first, one row per reading: when, the number, and how it was graded. Never colour alone.
 *  `photos` is this phone's photo per measurement_id: a picture of the meter display, if she took one. */
export function readingsTable(rows, photos = new Map()) {
  if (!rows || !rows.length) return h('p', { className: 'muted', textContent: T.noData });
  return h('table', {}, ...rows.map(r => {
    const ph = photos.get(r.measurement_id);
    return h('tr', {},
      h('td', { textContent: fmt(r.measured_at_utc) }),
      h('td', { className: 'num', textContent: r.metric_type === 'BLOOD_PRESSURE' ? `${r.primary_value}/${r.secondary_value}` : String(r.primary_value) }),
      h('td', { className: String(r.severity_level || '').startsWith('CRITICAL') ? 'warn' : '', textContent: T.sevShort[r.severity_level] || '' }),
      h('td', {}, ph ? photoThumb(ph, { label: T.photoReading, onClick: () => photoViewer(ph, {}) }) : ''));
  }));
}

export async function readingsScreen({ show, back }) {
  let body;
  try {
    const rows = await fetchReadings(14, 50);
    body = readingsTable(rows, await photoMap('measurement', rows.map(r => r.measurement_id)));
  } catch { body = h('p', { className: 'warn', textContent: T.loadFail }); }
  show(h('h1', { textContent: T.readings }), body, back ? h('button', { className: 'big ghost', textContent: T.back, onclick: back }) : '');
}
