// Which dose should ring, at what minute, and what silences it. Pure functions only: no DOM, no audio, unit-tested.
// The alarm never decides anything clinical: it only says "this dose's time has arrived and it is not logged yet".

/** A dose that came due this long ago is still worth an alarm. Older is not: opening the app at night must not
 *  blast an alarm for the breakfast dose. The dose still shows as overdue on the home screen. */
export const ALARM_WINDOW_MIN = 30;

/** A dismissed alarm stays dismissed for this long (one day: the same slot never rings twice). */
export const DISMISS_TTL_HOURS = 24;

/** How long "مش دلوقتي" keeps the permission question away. */
export const NOTIFY_SNOOZE_DAYS = 3;

/** Identity of one dose slot: a schedule at one instant, the same pair the server uses for the unique index. */
export const slotKey = slot => `${slot.schedule.schedule_id}@${slot.slotUtc}`;

/** The minute the alarm should start for this slot: the dose time itself. Null when the slot time is unparseable. */
export function alarmAt(slot) {
  const t = Date.parse(slot.slotUtc);
  return Number.isFinite(t) ? t : null;
}

/** Whole minutes from `now` until this slot rings (0 = now, negative = already due). */
export function minutesToAlarm(slot, now = new Date()) {
  const t = alarmAt(slot);
  return t === null ? null : Math.round((t - now.getTime()) / 60000);
}

/**
 * The dose that should be ringing at `now`, or null.
 * Rules, in order: pending only (a TAKEN, SKIPPED or MISSED dose never rings), its time has arrived, it arrived no
 * more than `windowMin` ago, she has not dismissed it, and the OLDEST such dose wins so a queue cannot hide the first.
 */
export function dueAlarm(slots, now = new Date(), { windowMin = ALARM_WINDOW_MIN, dismissed = [] } = {}) {
  const t = now.getTime(), gone = new Set(dismissed || []);
  return (slots || [])
    .filter(s => s && s.schedule && s.status === 'PENDING' && !gone.has(slotKey(s)))
    .map(s => ({ s, at: alarmAt(s) }))
    .filter(x => x.at !== null && x.at <= t && t - x.at <= windowMin * 60000)
    .sort((a, b) => a.at - b.at)
    .map(x => x.s)[0] || null;
}

/** Drop dismissals older than the TTL and anything malformed (localStorage is untrusted input). */
export const pruneDismissed = (list, now = new Date(), ttlHours = DISMISS_TTL_HOURS) =>
  (Array.isArray(list) ? list : []).filter(e => e && typeof e.key === 'string' && Number.isFinite(e.at)
    && now.getTime() - e.at >= 0 && now.getTime() - e.at < ttlHours * 3600000);

/** Add one dismissal. Only this slot is silenced: the other doses still ring. */
export const dismissSlot = (list, slot, now = new Date()) =>
  [...pruneDismissed(list, now), { key: slotKey(slot), at: now.getTime() }];

export const dismissedKeys = (list, now = new Date()) => pruneDismissed(list, now).map(e => e.key);

/**
 * Ask for the notification permission only when the question means something: she has a dose time today to be
 * reminded about, the browser still allows asking, she has not said "مش دلوقتي" recently, and this is her phone
 * (never the caregiver's). Never on first load, before the app has anything to remind her about.
 */
export function shouldAskNotifications({ permission, slotCount, snoozedUntil = 0, role = 'PATIENT' } = {}, now = new Date()) {
  if (role !== 'PATIENT') return false;
  if (permission !== 'default') return false;
  if (!(slotCount > 0)) return false;
  return now.getTime() >= Number(snoozedUntil || 0);
}
