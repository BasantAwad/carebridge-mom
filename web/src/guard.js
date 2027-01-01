// Double-dose prevention. Pure functions, no I/O, fully unit-tested.
// A "slot" = one schedule at one scheduled UTC instant. A slot may be resolved ONCE.

const RESOLVED = new Set(['TAKEN', 'SKIPPED', 'MISSED']);

/**
 * Can this slot still be logged?
 * TAKEN is final. MISSED and SKIPPED stay correctable: she may take a dose late, or tap "skip" by mistake.
 * Refusing those is what made the app tell her she had already taken a dose she never took.
 */
export function canLogDose(logs, scheduleId, scheduledUtc) {
  const hit = logs.find(l => l.schedule_id === scheduleId && l.scheduled_datetime_utc === scheduledUtc && RESOLVED.has(l.status));
  if (!hit) return { ok: true };
  if (hit.status === 'TAKEN') return { ok: false, reason: 'ALREADY_TAKEN', existing: hit };
  return { ok: true, late: true, existing: hit };
}

/** A slot may be logged from `beforeMin` before its time: a wrong tap at breakfast must not mark the evening dose. */
export function logWindowOpen(scheduledUtc, now = new Date(), beforeMin = 30) {
  const t = new Date(scheduledUtc).getTime();
  return Number.isFinite(t) && now.getTime() >= t - beforeMin * 60000;
}

export function localDateKey(date, timeZone = 'Africa/Cairo') {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** Answers "did I take it today?" for one medication, from logs only (never guessed). */
export function takenToday(logs, medicationId, now = new Date(), timeZone = 'Africa/Cairo') {
  const today = localDateKey(now, timeZone);
  const taken = logs.filter(l => l.medication_id === medicationId && l.status === 'TAKEN' && l.action_datetime_utc
    && localDateKey(new Date(l.action_datetime_utc), timeZone) === today);
  return { taken: taken.length > 0, count: taken.length, lastTakenUtc: taken.map(l => l.action_datetime_utc).sort().pop() ?? null };
}

/** Convert today's local "HH:MM" in the given zone to a UTC ISO string (DST-safe via Intl probing). */
export function slotToUtcIso(hhmm, now = new Date(), timeZone = 'Africa/Cairo') {
  const [h, m] = hhmm.split(':').map(Number);
  const [y, mo, d] = localDateKey(now, timeZone).split('-').map(Number);
  let guess = Date.UTC(y, mo - 1, d, h, m);
  for (let i = 0; i < 2; i++) { // correct by the zone offset at that instant
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit',
      day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(guess));
    const g = Object.fromEntries(parts.map(p => [p.type, +p.value]));
    const asUtc = Date.UTC(g.year, g.month - 1, g.day, g.hour, g.minute);
    guess += Date.UTC(y, mo - 1, d, h, m) - asUtc;
  }
  return new Date(guess).toISOString().replace('.000Z', '+00:00');
}
