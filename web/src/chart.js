// Pure chart maths (unit-tested) + a tiny SVG line-chart builder. No dependency.
export function extent(values, pad = 0, floor = null, ceil = null) {
  if (!values.length) return [0, 1];
  let lo = Math.min(...values), hi = Math.max(...values);
  if (floor != null) lo = Math.min(lo, floor);
  if (ceil != null) hi = Math.max(hi, ceil);
  if (lo === hi) { lo -= 1; hi += 1; }
  return [lo - pad, hi + pad];
}
/** Linear map of v from [a,b] to [c,d]. */
export const lerp = (v, a, b, c, d) => (b === a ? (c + d) / 2 : c + ((v - a) / (b - a)) * (d - c));

/** Points [{t(ms), v}] -> SVG path "M..L.." in a w x h box with padding. y grows downward. */
export function linePath(points, { w, h, padL = 40, padR = 8, padT = 8, padB = 24, xr, yr }) {
  return points.map((p, i) => `${i ? 'L' : 'M'}${lerp(p.t, xr[0], xr[1], padL, w - padR).toFixed(1)} ${lerp(p.v, yr[0], yr[1], h - padB, padT).toFixed(1)}`).join('');
}

/** Select + order measurements of one metric inside the last `days` days. */
export function series(measurements, metric, field, now, days) {
  const start = now.getTime() - days * 864e5;
  return measurements.filter(m => m.metric_type === metric && m[field] != null && new Date(m.measured_at_utc).getTime() >= start)
    .map(m => ({ t: new Date(m.measured_at_utc).getTime(), v: m[field] })).sort((a, b) => a.t - b.t);
}

/** Build an accessible SVG line chart. series: [{points, cls, label}], refLines: [{v,label}] */
export function lineChart({ series: ss, refLines = [], now, days, w = 340, h = 200, fmtDate }) {
  const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${w} ${h}`); svg.setAttribute('role', 'img'); svg.setAttribute('class', 'chart');
  const all = ss.flatMap(s => s.points.map(p => p.v));
  const yr = extent(all, 5, ...(refLines.length ? [Math.min(...refLines.map(r => r.v)), Math.max(...refLines.map(r => r.v))] : [null, null]));
  const xr = [now.getTime() - days * 864e5, now.getTime()];
  const el = (n, a, txt) => { const e = document.createElementNS(NS, n); Object.entries(a).forEach(([k, v]) => e.setAttribute(k, v)); if (txt != null) e.textContent = txt; return e; };
  const X = t => lerp(t, xr[0], xr[1], 40, w - 8), Y = v => lerp(v, yr[0], yr[1], h - 24, 8);
  for (const r of refLines) { svg.append(el('line', { x1: 40, x2: w - 8, y1: Y(r.v), y2: Y(r.v), class: 'ref' }), el('text', { x: 4, y: Y(r.v) + 5, class: 'axis' }, String(r.v))); }
  svg.append(el('line', { x1: 40, x2: w - 8, y1: h - 24, y2: h - 24, class: 'axis-line' }));
  [xr[0], (xr[0] + xr[1]) / 2, xr[1]].forEach((t, i) => svg.append(el('text', { x: [40, w / 2, w - 8][i], y: h - 4, class: 'axis', 'text-anchor': ['start', 'middle', 'end'][i] }, fmtDate ? fmtDate(new Date(t)) : '')));
  for (const s of ss) {
    if (s.points.length > 1) svg.append(el('path', { d: linePath(s.points, { w, h, xr, yr }), class: `line ${s.cls}` }));
    s.points.forEach(p => svg.append(el('circle', { cx: X(p.t), cy: Y(p.v), r: 4, class: `dot ${s.cls}` })));
  }
  svg.setAttribute('aria-label', ss.map(s => `${s.label}: ${s.points.length}`).join('، '));
  return svg;
}
