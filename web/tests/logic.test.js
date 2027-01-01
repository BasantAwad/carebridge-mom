import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classifyBP, classifyGlucose } from '../src/thresholds.js';
import { canLogDose, logWindowOpen, takenToday, slotToUtcIso, localDateKey } from '../src/guard.js';

const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const T = read('../../shared/thresholds.default.json');
const V = read('../../shared/threshold_vectors.json');

for (const r of V.bp) test(`bp ${r.sys}/${r.dia} -> ${r.expect}`, () => assert.equal(classifyBP(r.sys, r.dia, T), r.expect));
for (const r of V.glucose) test(`glucose ${r.mgdl} ${r.context} -> ${r.expect}`, () => assert.equal(classifyGlucose(r.mgdl, r.context, T), r.expect));

test('double-dose: same slot cannot be resolved twice', () => {
  const logs = [{ schedule_id: 's1', scheduled_datetime_utc: 'X', status: 'TAKEN' }];
  assert.equal(canLogDose(logs, 's1', 'X').ok, false);
  assert.equal(canLogDose(logs, 's1', 'Y').ok, true);
  assert.equal(canLogDose(logs, 's2', 'X').ok, true);
});

test('double-dose: a missed or skipped slot can still be corrected to taken, a taken one cannot', () => {
  const missed = [{ schedule_id: 's1', scheduled_datetime_utc: 'X', status: 'MISSED' }];
  const g = canLogDose(missed, 's1', 'X');
  assert.equal(g.ok, true); assert.equal(g.late, true); assert.equal(g.existing.status, 'MISSED');
  assert.equal(canLogDose([{ schedule_id: 's1', scheduled_datetime_utc: 'X', status: 'SKIPPED' }], 's1', 'X').late, true);
  assert.equal(canLogDose([{ schedule_id: 's1', scheduled_datetime_utc: 'X', status: 'TAKEN' }], 's1', 'X').ok, false);
});

test('a dose cannot be logged hours before its time', () => {
  const slot = '2026-01-05T18:00:00+00:00';                        // 20:00 Cairo
  assert.equal(logWindowOpen(slot, new Date('2026-01-05T18:05:00Z')), true);
  assert.equal(logWindowOpen(slot, new Date('2026-01-05T17:35:00Z')), true);   // 25 min early: allowed
  assert.equal(logWindowOpen(slot, new Date('2026-01-05T07:00:00Z')), false);  // breakfast tap: refused
});

test('takenToday uses Cairo calendar day, not UTC', () => {
  // 22:30 UTC on Jan 1 = 00:30 Cairo on Jan 2 (UTC+2 in winter)
  const logs = [{ medication_id: 'm', status: 'TAKEN', action_datetime_utc: '2026-01-01T22:30:00+00:00' }];
  assert.equal(takenToday(logs, 'm', new Date('2026-01-02T08:00:00Z')).taken, true);
  assert.equal(takenToday(logs, 'm', new Date('2026-01-01T12:00:00Z')).taken, false);
});

test('slotToUtcIso converts Cairo local time (winter UTC+2)', () => {
  assert.equal(slotToUtcIso('08:00', new Date('2026-01-05T10:00:00Z')), '2026-01-05T06:00:00.000+00:00'.replace('.000', ''));
  assert.equal(localDateKey(new Date('2026-01-01T22:30:00Z')), '2026-01-02');
});

import { b64urlToBytes, glucoseContextValid, validTime } from '../src/util.js';
test('util: base64url, glucose context, time validation', () => {
  assert.deepEqual([...b64urlToBytes('AQID')], [1, 2, 3]);
  assert.deepEqual([...b64urlToBytes('-_8')], [251, 255]);
  assert.equal(glucoseContextValid(''), false);
  assert.equal(glucoseContextValid('FASTING'), true);
  assert.equal(validTime('08:00'), true);
  assert.equal(validTime('24:00'), false);
  assert.equal(validTime('8:00'), false);
});

import { normalize, searchCatalog } from '../src/catalog.js';
// SYNTHETIC fixtures only (not real drugs).
const FIX = [
  { id: '1', brand_en: 'Alphazol', brand_ar: 'ألفازول', generic: 'testsubstance one' },
  { id: '2', brand_en: 'Betamex Forte', brand_ar: 'بيتامكس', generic: 'testsubstance two' },
  { id: '3', brand_en: 'Gammaril', brand_ar: 'جامّاريل', generic: 'alphazol-like' },
];
test('catalog: normalize Arabic variants', () => {
  assert.equal(normalize('ألفازُول'), normalize('الفازول'));
  assert.equal(normalize('  Alpha   ZOL '), 'alpha zol');
});
test('catalog: ranking prefix > word prefix > generic > substring; min 2 chars', () => {
  assert.deepEqual(searchCatalog(FIX, 'alp').map(x => x.id), ['1', '3']);
  assert.deepEqual(searchCatalog(FIX, 'forte').map(x => x.id), ['2']);
  assert.deepEqual(searchCatalog(FIX, 'الفاز').map(x => x.id), ['1']);
  assert.deepEqual(searchCatalog(FIX, 'a'), []);
  assert.deepEqual(searchCatalog(FIX, 'zzz'), []);
});
test('shipped catalog is empty (medical data only via reviewed commit)', () => {
  assert.deepEqual(read('../../shared/drug_catalog.seed.json').items, []);
});
