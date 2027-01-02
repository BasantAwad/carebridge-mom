// The morning line: which line belongs to a given morning, when it may appear, and that the bank keeps its promises.
// backend/tests/test_greetings.py runs the same vectors, so the server and the phone cannot drift apart.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cycleOrder, dayIndex, lineForDate, lineIndexForDay, shouldShowGreeting } from '../src/greeting-logic.js';

const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const BANK = read('../../shared/greetings.json');
const VECTORS = read('../../shared/greeting_vectors.json');
const N = BANK.lines.length;

// a local date key `n` days after `from`, without touching a timezone: the rotation only counts calendar days
const plus = (from, n) => {
  const d = new Date(Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10)) + n * 86400000);
  return d.toISOString().slice(0, 10);
};

test('the shared vectors pin this rotation to the server\'s words', () => {
  for (const row of VECTORS.days) assert.equal(lineForDate(BANK, row.date), row.line, row.date);
});

test('never the same line twice in a row, and every line comes round', () => {
  const seq = Array.from({ length: 840 }, (_, i) => lineForDate(BANK, plus(BANK.epoch, i - 40)));
  for (let i = 1; i < seq.length; i++) assert.notEqual(seq[i], seq[i - 1], `repeat at day ${i - 40}`);
  for (let i = 0; i + 2 * N <= seq.length; i++) assert.equal(new Set(seq.slice(i, i + 2 * N)).size, N);
  assert.equal(new Set(seq).size, N, 'a line that never comes up is dead weight');
});

test('a cycle is a shuffled bag: deterministic, and different from its neighbours', () => {
  assert.deepEqual(cycleOrder(3, N), cycleOrder(3, N));
  assert.deepEqual([...cycleOrder(3, N)].sort((a, b) => a - b), Array.from({ length: N }, (_, i) => i));
  assert.notDeepEqual(cycleOrder(3, N), cycleOrder(4, N));
  // inside a cycle the bag order holds, except possibly the first two positions (the seam fix may swap them)
  assert.deepEqual([lineIndexForDay(0, N), lineIndexForDay(1, N)].sort((a, b) => a - b), [cycleOrder(0, N)[0], cycleOrder(0, N)[1]].sort((a, b) => a - b));
  for (let k = 2; k < N; k++) assert.equal(lineIndexForDay(k, N), cycleOrder(0, N)[k]);
  // and the seam never repeats the line the previous cycle ended on
  assert.notEqual(lineIndexForDay(N, N), lineIndexForDay(N - 1, N));
  assert.notEqual(lineIndexForDay(2 * N, N), lineIndexForDay(2 * N - 1, N));
});

test('days are calendar days, so DST cannot shift the greeting', () => {
  assert.equal(dayIndex('2026-01-02', '2026-01-01'), 1);
  assert.equal(dayIndex('2027-01-01', '2026-01-01'), 365);         // 2026 is not a leap year
  assert.equal(dayIndex('2026-04-26', '2026-04-24'), 2);           // across Egypt's DST change
});

test('a broken bank or date shows nothing rather than throwing at her', () => {
  assert.equal(lineForDate(null, '2026-01-05'), null);
  assert.equal(lineForDate({ epoch: '2026-01-01', lines: ['أ', 'ب'] }, '2026-01-05'), null);
  assert.equal(lineForDate(BANK, 'yesterday'), null);
  assert.equal(lineForDate(BANK, ''), null);
  assert.equal(lineForDate({ epoch: '2026-01-01', lines: BANK.lines.slice(0, 3) }, '2026-01-05').length > 0, true);
  assert.throws(() => lineIndexForDay(0, 2));
});

test('the line is a morning thing: never in the evening, never on the caregiver phone', () => {
  const on = { enabled: true };
  assert.equal(shouldShowGreeting({ ...on, hour: 5 }), true);
  assert.equal(shouldShowGreeting({ ...on, hour: 9 }), true);
  assert.equal(shouldShowGreeting({ ...on, hour: 12 }), true);    // the hour her family chose
  assert.equal(shouldShowGreeting({ ...on, hour: 13 }), true);
  assert.equal(shouldShowGreeting({ ...on, hour: 14 }), false);
  assert.equal(shouldShowGreeting({ ...on, hour: 4 }), false);
  assert.equal(shouldShowGreeting({ ...on, hour: 21 }), false);
  assert.equal(shouldShowGreeting({ enabled: false, hour: 9 }), false);
  assert.equal(shouldShowGreeting({ hour: 9 }), false);
  assert.equal(shouldShowGreeting({ enabled: true, hour: undefined }), false);
  assert.equal(shouldShowGreeting(), false);
});

test('the bank keeps the promises: short, unique, never a question, never about her health', () => {
  assert.ok(N >= 8, 'a handful of lines would read like a machine within a week');
  assert.equal(new Set(BANK.lines).size, N);
  for (const line of BANK.lines) {
    assert.ok(line.length >= 4 && line.length <= 45, line);
    assert.ok(!line.includes('?') && !line.includes('؟'), line);
    assert.ok(!/دوا|جرعة|قياس|ضغط|سكر|دكتور/.test(line), line);
    assert.ok(!line.includes('\n'), line);
  }
  assert.ok(BANK.morning.base_minute >= 11 * 60 && BANK.morning.latest_minute <= 14 * 60, 'never in the evening');
  assert.ok(BANK.in_app.last_hour >= BANK.morning.latest_minute / 60, 'the home screen must still show it when the push lands');
});

// The service worker is never loaded by a test, so a deleted branch would only show on her phone.
test('the service worker shows the morning line plainly and can be told to stop', () => {
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("d.kind === 'greeting'"), 'sw.js lost the greeting branch');
  assert.ok(sw.includes('greeting-off') && sw.includes('cbm-prefs'), 'sw.js cannot see the off switch');
  assert.ok(sw.includes("'greetings.json'"), 'greetings.json must be precached or the line vanishes offline');
  const branch = sw.slice(sw.indexOf("d.kind === 'greeting'"), sw.indexOf('const alarm = !!d.alarm'));
  for (const banned of ['requireInteraction', 'renotify', 'vibrate', 'tag:']) assert.ok(!branch.includes(banned), `a greeting must not use ${banned}`);
});
