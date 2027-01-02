// Which line belongs to a given morning, and when it may sit on the screen. Pure: no DOM, no storage, unit-tested.
// backend/app/greetings.py runs the same algorithm over the same bank (shared/greetings.json), so the notification
// and the line on the home screen are always the same words for the same morning.

/** The hours the line may sit on the home screen: early morning until the afternoon, so it covers the 12:00 push
 *  her family chose and never shows an evening "good morning". */
export const IN_APP_FIRST_HOUR = 5;
export const IN_APP_LAST_HOUR = 14;

const DAY_MS = 86400000;
const utcDay = s => Math.floor(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY_MS);

/** Calendar days since the bank's epoch for a local "YYYY-MM-DD" date. Calendar days, not 24-hour blocks: Egypt
 *  uses DST, and a greeting must not jump by an hour twice a year. */
export const dayIndex = (dateKey, epoch) => utcDay(dateKey) - utcDay(epoch);

/** The same 32-bit LCG the Python side uses. Integer-only on purpose: the two must produce one stream. */
const rng = seed => {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s >>> 8; };
};

/** The order the bank is read in for one cycle: a shuffled bag, so every line appears once before any comes back. */
export function cycleOrder(cycle, n) {
  const next = rng(Math.imul(cycle + 1, 0x9E3779B1) >>> 0);
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) { const j = next() % (i + 1); [order[i], order[j]] = [order[j], order[i]]; }
  return order;
}

/**
 * Which line belongs to day `index` (days since the epoch).
 * Never the same line twice in a row: a bag cannot repeat inside a cycle, and at the seam the new cycle's first
 * line is swapped with its second when it would repeat the old cycle's last line. Swapping positions 0 and 1
 * leaves the last element alone (n >= 3), so the seam fix stays local and needs no recursion.
 */
export function lineIndexForDay(index, n) {
  if (n < 3) throw new Error('a bank of fewer than 3 lines cannot rotate without repeating');
  const cycle = Math.floor(index / n), pos = index - cycle * n;
  const order = cycleOrder(cycle, n);
  if (order[0] === cycleOrder(cycle - 1, n)[n - 1]) [order[0], order[1]] = [order[1], order[0]];
  return order[pos];
}

/** Today's line, or null when the bank did not load (offline on the very first run, or a broken file). */
export function lineForDate(bank, dateKey) {
  const lines = bank?.lines, epoch = bank?.epoch;
  if (!Array.isArray(lines) || lines.length < 3 || typeof epoch !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey || '')) return null;
  return lines[lineIndexForDay(dayIndex(dateKey, epoch), lines.length)] ?? null;
}

/** May the line sit on the home screen right now? Morning and early afternoon only: an evening "good morning" is a bug. */
export const shouldShowGreeting = ({ enabled, hour, firstHour = IN_APP_FIRST_HOUR, lastHour = IN_APP_LAST_HOUR } = {}) =>
  !!enabled && Number.isFinite(hour) && hour >= firstHour && hour < lastHour;
