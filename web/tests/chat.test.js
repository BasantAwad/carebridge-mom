import { test } from 'node:test';
import assert from 'node:assert/strict';
import { T } from '../src/i18n.js';
import { guardReason, lastReading, localAnswer, norm, whenText } from '../src/chat-logic.js';

const meds = [{ medication_id: 'm1', name_ar: 'كونكور 5 مجم', name_en: 'Concor 5mg', is_active: 1, approval_status: 'APPROVED' }];
const schedules = [
  { schedule_id: 's1', medication_id: 'm1', scheduled_time_local: '08:00', is_enabled: 1, days_of_week: '1,2,3,4,5,6,7' },
  { schedule_id: 's2', medication_id: 'm1', scheduled_time_local: '20:00', is_enabled: 1, days_of_week: '1,2,3,4,5,6,7' },
];
const now = new Date('2027-01-02T18:00:00+02:00');   // 18:00 in Cairo: the 20:00 dose is still ahead

test('an emergency is refused before anything else', () => {
  assert.equal(guardReason('ماما وقعت'), 'urgent');
  // the urgent list is the server's: a reworded emergency still gets refused, just as a medical question
  assert.equal(guardReason('ماما مش قادرة تتنفس'), 'medical');
  assert.equal(localAnswer('ماما وقعت على الأرض').kind, 'refused');
});

test('a medical question never leaves the phone', () => {
  assert.equal(guardReason('الدوا ده بيأثر على الكلى؟'), 'medical');
  assert.equal(guardReason('عندها دوخة'), 'medical');
  const out = localAnswer('عندها دوخة');
  assert.equal(out.kind, 'refused');
  assert.equal(out.reply, T.chatRefused);
});

test('a dose question by name is refused, not searched', () => {
  assert.equal(guardReason('كونكور', meds.map(m => m.name_ar)), 'medication');
});

test('numbers are refused: the guard never reads a reading out of a question', () => {
  assert.equal(guardReason('عندي 107 على 79'), 'numbers');
  assert.equal(guardReason('عندي ١٥٠ سكر'), 'medical');       // Arabic-Indic digits fold to Western, and سكر is a health word
});

test('a general question is left to the server, which is the only place a search can happen', () => {
  assert.equal(guardReason('الطقس النهاردة ايه'), null);
  assert.equal(localAnswer('الطقس النهاردة ايه', { meds, schedules }).kind, 'server');
});

test('the next dose is answered from the phone, with no network at all', () => {
  const out = localAnswer('الدوا الجاي امتى', { meds, schedules, logs: [], now });
  assert.equal(out.kind, 'answer');
  assert.match(out.reply, /كونكور/);
  assert.match(out.reply, /8:00|٠٨|08/);
});

test('today\'s doses: nothing logged means nothing taken', () => {
  const out = localAnswer('خدت كام دوا النهاردة', { meds, schedules, logs: [], now });
  assert.equal(out.kind, 'answer');
  assert.match(out.reply, /0 من 2|٠ من ٢/);
});

test('the last reading is the newest one, whatever order the store holds', () => {
  const measurements = [
    { metric_type: 'BLOOD_PRESSURE', primary_value: 107, secondary_value: 79, pulse_bpm: 80, unit: 'mmHg', measured_at_utc: '2027-01-02T16:30:00+02:00' },
    { metric_type: 'BLOOD_PRESSURE', primary_value: 130, secondary_value: 85, unit: 'mmHg', measured_at_utc: '2026-12-28T09:00:00+02:00' },
  ];
  assert.equal(lastReading(measurements).sys, 107);
  const out = localAnswer('آخر قراءة ضغط', { measurements, now });
  assert.equal(out.kind, 'answer');
  assert.match(out.reply, /107\/79/);
  assert.match(out.reply, /80/);
});

test('no readings on the phone says so, rather than answering nothing', () => {
  assert.equal(localAnswer('آخر قراءة ضغط', { measurements: [], now }).reply, T.chatNoReading);
});

test('a reading question is answered even though it contains a health word', () => {
  // order matters: the log's own questions are answered before the guard looks at the word ضغط
  assert.equal(guardReason('آخر قراءة ضغط'), 'medical');
  assert.equal(localAnswer('آخر قراءة ضغط', { measurements: [], now }).kind, 'answer');
});

test('who are you, thanks and hello are answered on the phone', () => {
  assert.equal(localAnswer('مين انت').reply, T.chatWho);
  assert.equal(localAnswer('شكرا').reply, T.chatThanks);
  assert.equal(localAnswer('السلام عليكم').reply, T.chatGreet);
});

test('Arabic-Indic digits and letters fold the same way the server folds them', () => {
  assert.equal(norm('١٢٣'), '123');
  assert.equal(norm('أدوية'), norm('ادويه'));
});

test('a time reads as today when it is today, and with a date when it is not', () => {
  assert.match(whenText('2027-01-02T16:30:00+02:00', now), /النهاردة/);
  assert.doesNotMatch(whenText('2026-12-28T09:00:00+02:00', now), /النهاردة/);
});
