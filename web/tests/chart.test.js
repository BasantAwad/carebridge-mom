import test from 'node:test';
import assert from 'node:assert/strict';
import { extent, lerp, linePath, series } from '../src/chart.js';

test('lerp maps endpoints and handles a zero-width range', () => {
  assert.equal(lerp(0, 0, 10, 100, 200), 100); assert.equal(lerp(10, 0, 10, 100, 200), 200); assert.equal(lerp(5, 0, 10, 100, 200), 150);
  assert.equal(lerp(5, 3, 3, 0, 10), 5);
});
test('extent pads, includes reference floor/ceil, and never collapses', () => {
  assert.deepEqual(extent([100, 120], 5), [95, 125]);
  assert.deepEqual(extent([100, 120], 0, 90, 140), [90, 140]);
  assert.deepEqual(extent([], 5), [0, 1]);
  const [lo, hi] = extent([120]); assert.ok(hi > lo);
});
test('linePath: first point is M, y inverted, empty is empty', () => {
  const o = { w: 100, h: 100, padL: 0, padR: 0, padT: 0, padB: 0, xr: [0, 10], yr: [0, 100] };
  assert.equal(linePath([{ t: 0, v: 0 }, { t: 10, v: 100 }], o), 'M0.0 100.0L100.0 0.0');
  assert.equal(linePath([], o), '');
});
test('series: filters metric/window/null and sorts by time', () => {
  const now = new Date('2026-02-01T00:00:00Z');
  const ms = [
    { metric_type: 'BLOOD_PRESSURE', primary_value: 130, measured_at_utc: '2026-01-30T00:00:00Z' },
    { metric_type: 'BLOOD_PRESSURE', primary_value: 140, measured_at_utc: '2026-01-25T00:00:00Z' },
    { metric_type: 'BLOOD_PRESSURE', primary_value: 150, measured_at_utc: '2025-12-01T00:00:00Z' },   // outside window
    { metric_type: 'BLOOD_GLUCOSE', primary_value: 99, measured_at_utc: '2026-01-30T00:00:00Z' },
    { metric_type: 'BLOOD_PRESSURE', primary_value: 120, secondary_value: null, measured_at_utc: '2026-01-29T00:00:00Z' },
  ];
  assert.deepEqual(series(ms, 'BLOOD_PRESSURE', 'primary_value', now, 14).map(p => p.v), [140, 120, 130]);
  assert.deepEqual(series(ms, 'BLOOD_PRESSURE', 'secondary_value', now, 14), []);
});
