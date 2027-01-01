// The dose alarm's logic: which dose rings, at what minute, and what silences it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ALARM_WINDOW_MIN, NOTIFY_SNOOZE_DAYS, alarmAt, dismissedKeys, dismissSlot, dueAlarm,
  minutesToAlarm, pruneDismissed, shouldAskNotifications, slotKey,
} from '../src/alarm-logic.js';
import { todaySlots } from '../src/ui-logic.js';

// Monday 2026-01-05, Cairo (UTC+2 in winter).
const at = hhmm => new Date(`2026-01-05T${hhmm}:00Z`);            // UTC instant
const meds = [{ medication_id: 'm1', name_ar: 'دوا', is_active: 1, approval_status: 'APPROVED' }];
const scheds = [
  { schedule_id: 's1', medication_id: 'm1', scheduled_time_local: '08:00', is_enabled: 1, days_of_week: '1,2,3,4,5,6,7' },
  { schedule_id: 's2', medication_id: 'm1', scheduled_time_local: '14:00', is_enabled: 1, days_of_week: '1,2,3,4,5,6,7' },
];
const slotAt = (utcIso, id = 's1') => ({
  schedule: { schedule_id: id }, med: meds[0], time: '08:00', minutes: 480,
  slotUtc: utcIso, status: 'PENDING',
});

test('a dose rings at its own minute, not a second before', () => {
  const s = slotAt('2026-01-05T06:00:00+00:00');                  // 08:00 Cairo
  assert.equal(alarmAt(s), Date.parse('2026-01-05T06:00:00Z'));
  assert.equal(minutesToAlarm(s, at('05:59')), 1);
  assert.equal(minutesToAlarm(s, at('06:00')), 0);
  assert.equal(minutesToAlarm(s, at('06:07')), -7);
  assert.equal(dueAlarm([s], at('05:59')), null);                  // early: silent
  assert.equal(dueAlarm([s], at('06:00')), s);                     // due: rings
  assert.equal(dueAlarm([s], at('06:12')), s);                     // late but inside the window: still rings
});

test('the ring window closes, so opening the app at night is not an alarm for breakfast', () => {
  const s = slotAt('2026-01-05T06:00:00+00:00');
  const inside = new Date(Date.parse('2026-01-05T06:00:00Z') + ALARM_WINDOW_MIN * 60000);
  const outside = new Date(inside.getTime() + 60000);
  assert.equal(dueAlarm([s], inside), s);
  assert.equal(dueAlarm([s], outside), null);
});

test('a recorded dose never rings: TAKEN, SKIPPED and MISSED are all silent', () => {
  const now = at('06:05');
  for (const status of ['TAKEN', 'SKIPPED', 'MISSED']) assert.equal(dueAlarm([{ ...slotAt('2026-01-05T06:00:00+00:00'), status }], now), null, status);
});

test('the OLDEST due dose rings first, so a queue cannot hide the first one', () => {
  const slots = todaySlots(meds, scheds, [], at('12:30'));         // 14:30 Cairo: 08:00 and 14:00 both past
  assert.deepEqual(slots.map(s => s.schedule.schedule_id), ['s1', 's2']);
  const r = dueAlarm(slots, at('12:30'), { windowMin: 24 * 60 });
  assert.equal(r.schedule.schedule_id, 's1');
});

test('dismissing silences that one dose for the day, never the others', () => {
  const a = slotAt('2026-01-05T06:00:00+00:00', 's1'), b = slotAt('2026-01-05T06:00:00+00:00', 's2');
  const now = at('06:03');
  const list = dismissSlot([], a, now);
  assert.deepEqual(dismissedKeys(list, now), [slotKey(a)]);
  assert.equal(dueAlarm([a, b], now, { dismissed: dismissedKeys(list, now) }), b);   // the other dose still rings
  const nextDay = new Date(now.getTime() + 25 * 3600000);
  assert.deepEqual(dismissedKeys(list, nextDay), []);                                // forgets after the TTL
});

test('dismissals are untrusted input: malformed rows and future stamps are dropped', () => {
  const now = at('06:00');
  assert.deepEqual(pruneDismissed(null, now), []);
  assert.deepEqual(pruneDismissed([{ key: 'x' }, { at: 1 }, { key: 'ok', at: now.getTime() }, { key: 'future', at: now.getTime() + 6e6 }], now),
    [{ key: 'ok', at: now.getTime() }]);
});

test('a slot without a parseable time can never ring', () => {
  assert.equal(alarmAt(slotAt('not-a-date')), null);
  assert.equal(minutesToAlarm(slotAt('not-a-date'), at('06:00')), null);
  assert.equal(dueAlarm([slotAt('not-a-date')], at('06:00')), null);
});

test('no doses: nothing rings', () => {
  assert.equal(dueAlarm([], at('06:00')), null);
  assert.equal(dueAlarm(null, at('06:00')), null);
});

test('the permission is asked only when there is a dose time to remind her about', () => {
  const now = at('06:00');
  const base = { permission: 'default', slotCount: 2 };
  assert.equal(shouldAskNotifications(base, now), true);
  assert.equal(shouldAskNotifications({ ...base, slotCount: 0 }, now), false, 'first load, nothing to remind about');
  assert.equal(shouldAskNotifications({ ...base, permission: 'granted' }, now), false);
  assert.equal(shouldAskNotifications({ ...base, permission: 'denied' }, now), false, 'she said no: never nag');
  assert.equal(shouldAskNotifications({ ...base, permission: 'unsupported' }, now), false);
  assert.equal(shouldAskNotifications({ ...base, role: 'CAREGIVER' }, now), false, 'not on the caregiver phone');
  const snoozedUntil = now.getTime() + NOTIFY_SNOOZE_DAYS * 864e5;
  assert.equal(shouldAskNotifications({ ...base, snoozedUntil }, now), false, '"مش دلوقتي" is respected');
  assert.equal(shouldAskNotifications({ ...base, snoozedUntil }, new Date(snoozedUntil)), true);
});

// Guards, same style as tests/shell.test.js: the service worker is not loaded by any test, so a deleted field would
// only show up on a real phone, at the moment the alarm matters.
test('service worker keeps the alarm fields on a dose push', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  for (const field of ['requireInteraction', 'vibrate', 'renotify', 'silent', 'cbm-alarm', 'cbm-dose-alarm']) {
    assert.ok(sw.includes(field), `sw.js lost "${field}"`);
  }
  assert.ok(!/innerHTML|eval\(/.test(sw), 'sw.js must not use innerHTML/eval');
});
