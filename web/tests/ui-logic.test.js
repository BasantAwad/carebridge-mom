import test from 'node:test';
import assert from 'node:assert/strict';
import { greeting, localHour, isoWeekday, todaySlots, progress, nextDue } from '../src/ui-logic.js';

// Monday 2026-01-05 06:00 UTC = 08:00 Cairo (UTC+2)
const NOW = new Date('2026-01-05T06:00:00Z');
const meds = [
  { medication_id: 'a', name_en: 'A', is_active: 1, approval_status: 'APPROVED' },
  { medication_id: 'b', name_en: 'B', is_active: 1, approval_status: 'PENDING_CAREGIVER_REVIEW' },
  { medication_id: 'r', name_en: 'R', is_active: 1, approval_status: 'REJECTED' },
  { medication_id: 'x', name_en: 'X', is_active: 0, approval_status: 'APPROVED' },
];
const sch = (id, med, t, extra = {}) => ({ schedule_id: id, medication_id: med, scheduled_time_local: t, is_enabled: 1, days_of_week: '1,2,3,4,5,6,7', ...extra });
const scheds = [sch('s1', 'a', '08:00'), sch('s2', 'a', '14:00'), sch('s3', 'b', '21:00'), sch('s4', 'r', '09:00'), sch('s5', 'x', '09:00'), sch('s6', 'a', '10:00', { is_enabled: 0 }), sch('s7', 'a', '11:00', { days_of_week: '2,3' })];

test('greeting by Cairo hour', () => {
  assert.equal(greeting(8, 'ماما'), 'صباح الخير يا ماما');
  assert.equal(greeting(13, 'تيتا'), 'نهارك سعيد يا تيتا');
  assert.equal(greeting(19, 'ماما'), 'مساء الخير يا ماما');
  assert.equal(greeting(2, 'ماما'), 'ليلتك سعيدة يا ماما');
});

test('local hour / weekday use Cairo, not UTC', () => {
  assert.equal(localHour(NOW), 8);
  assert.equal(localHour(new Date('2026-01-05T22:30:00Z')), 0);
  assert.equal(isoWeekday(NOW), 1);                                   // Monday
  assert.equal(isoWeekday(new Date('2026-01-05T22:30:00Z')), 2);      // already Tuesday in Cairo
});

test('todaySlots: excludes rejected/inactive/disabled/other-day; sorted; pending-review included', () => {
  const s = todaySlots(meds, scheds, [], NOW);
  assert.deepEqual(s.map(x => x.schedule.schedule_id), ['s1', 's2', 's3']);
  assert.ok(s.every(x => x.status === 'PENDING'));
});

test('progress + nextDue + celebration only when everything is TAKEN', () => {
  const logs = [{ schedule_id: 's1', scheduled_datetime_utc: '2026-01-05T06:00:00+00:00', status: 'TAKEN' }];
  let s = todaySlots(meds, scheds, logs, NOW);
  assert.deepEqual(progress(s), { total: 3, taken: 1, allDone: false });
  assert.equal(nextDue(s, NOW).slot.schedule.schedule_id, 's2');
  assert.equal(nextDue(s, NOW).overdue, false);
  const all = ['s1', 's2', 's3'].map((id, i) => ({ schedule_id: id, scheduled_datetime_utc: ['2026-01-05T06:00:00+00:00', '2026-01-05T12:00:00+00:00', '2026-01-05T19:00:00+00:00'][i], status: 'TAKEN' }));
  s = todaySlots(meds, scheds, all, NOW);
  assert.equal(progress(s).allDone, true);
  assert.equal(nextDue(s, NOW), null);
  // a SKIPPED slot resolves it but is not a celebration
  s = todaySlots(meds, scheds, all.map((l, i) => i === 1 ? { ...l, status: 'SKIPPED' } : l), NOW);
  assert.equal(progress(s).allDone, false);
});

test('nextDue surfaces the OLDEST unlogged dose, even when a later dose is still coming', () => {
  const late = new Date('2026-01-05T20:00:00Z'); // 22:00 Cairo, all slots passed
  const r = nextDue(todaySlots(meds, scheds, [], late), late);
  assert.equal(r.overdue, true);
  assert.equal(r.slot.schedule.schedule_id, 's1');   // 08:00, not the 19:00 one
  // 10:00 Cairo: the 08:00 dose is overdue and a 14:00 dose is still ahead -> the overdue one wins
  const mid = new Date('2026-01-05T08:00:00Z');
  const r2 = nextDue(todaySlots(meds, scheds, [], mid), mid);
  assert.equal(r2.overdue, true);
  assert.equal(r2.slot.schedule.schedule_id, 's1');
});

test('no schedules -> empty progress, no next dose', () => {
  assert.deepEqual(progress([]), { total: 0, taken: 0, allDone: false });
  assert.equal(nextDue([], NOW), null);
});

import { rejectReasonAr, sosDelivered, toggleDay } from '../src/ui-logic.js';
test('rejectReasonAr maps known and falls back', () => {
  assert.match(rejectReasonAr('rejected:out_of_physiological_range'), /خارج/);
  assert.match(rejectReasonAr('rejected:missing_field:x'), /ناقصة/);
  assert.equal(rejectReasonAr('rejected:weird'), 'السيرفر ما قبلش التسجيل');
  assert.equal(rejectReasonAr(undefined), 'السيرفر ما قبلش التسجيل');
});
test('toggleDay toggles, keeps order, never empties', () => {
  assert.equal(toggleDay('1,2,3', '5'), '1,2,3,5');
  assert.equal(toggleDay('1,2,3,5', '2'), '1,3,5');
  assert.equal(toggleDay('4', '4'), '4');
});

test('sosDelivered only says delivered when the outbox emptied', () => {
  assert.equal(sosDelivered({ sent: 1, pending: 0 }), true);
  assert.equal(sosDelivered({ sent: 0, pending: 1, offline: true }), false);
  assert.equal(sosDelivered({ sent: 0, pending: 1, status: 401 }), false);
  assert.equal(sosDelivered(null), false);
});

import { ageText } from '../src/ui-logic.js';
test('ageText buckets and never', () => {
  const t = { never: 'N', justNow: 'J', agoMin: n => `m${n}`, agoHr: n => `h${n}`, agoDay: n => `d${n}` };
  const now = Date.parse('2026-01-10T12:00:00Z');
  assert.equal(ageText(null, now, t), 'N'); assert.equal(ageText('garbage', now, t), 'N');
  assert.equal(ageText('2026-01-10T11:59:40Z', now, t), 'J'); assert.equal(ageText('2026-01-10T11:30:00Z', now, t), 'm30');
  assert.equal(ageText('2026-01-10T09:00:00Z', now, t), 'h3'); assert.equal(ageText('2026-01-07T12:00:00Z', now, t), 'd3');
  assert.equal(ageText('2026-01-11T12:00:00Z', now, t), 'N'); // future timestamp => not trusted
});
