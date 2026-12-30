// Pure home-screen logic (unit-tested): greeting, today's dose slots, progress, next dose.
import { slotToUtcIso } from './guard.js';

export const TZ = 'Africa/Cairo';

export function localHour(now = new Date(), timeZone = TZ) {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' }).format(now));
}
export function localMinutes(now = new Date(), timeZone = TZ) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(x => [x.type, +x.value]));
  return p.hour * 60 + p.minute;
}
/** ISO weekday Mon=1..Sun=7 in the given zone (matches the server's days_of_week). */
export function isoWeekday(now = new Date(), timeZone = TZ) {
  const w = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(now);
  return ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(w) + 1;
}

export function greeting(hour, name) {
  const g = hour >= 5 && hour < 12 ? 'صباح الخير' : hour >= 12 && hour < 17 ? 'نهارك سعيد' : hour >= 17 && hour < 22 ? 'مساء الخير' : 'ليلتك سعيدة';
  return `${g} يا ${name}`;
}

/** Every enabled schedule for an active, non-rejected medication that applies today, with its resolution status. */
export function todaySlots(meds, scheds, logs, now = new Date()) {
  const dow = String(isoWeekday(now));
  const byId = new Map(meds.filter(m => m.is_active && m.approval_status !== 'REJECTED').map(m => [m.medication_id, m]));
  const slots = [];
  for (const s of scheds) {
    const med = byId.get(s.medication_id);
    if (!med || !s.is_enabled || !String(s.days_of_week || '1,2,3,4,5,6,7').split(',').includes(dow)) continue;
    const slotUtc = slotToUtcIso(s.scheduled_time_local, now);
    const log = logs.find(l => l.schedule_id === s.schedule_id && l.scheduled_datetime_utc === slotUtc && ['TAKEN', 'SKIPPED', 'MISSED'].includes(l.status));
    const [hh, mm] = s.scheduled_time_local.split(':').map(Number);
    slots.push({ schedule: s, med, time: s.scheduled_time_local, minutes: hh * 60 + mm, slotUtc, status: log ? log.status : 'PENDING' });
  }
  return slots.sort((a, b) => a.minutes - b.minutes);
}

export function progress(slots) {
  const total = slots.length, taken = slots.filter(s => s.status === 'TAKEN').length;
  return { total, taken, allDone: total > 0 && slots.every(s => s.status !== 'PENDING') && taken === total };
}

/** Next thing to do: first pending slot not yet due; otherwise the most recent overdue pending slot. */
export function nextDue(slots, now = new Date()) {
  const nowMin = localMinutes(now), pending = slots.filter(s => s.status === 'PENDING');
  const upcoming = pending.find(s => s.minutes >= nowMin);
  if (upcoming) return { slot: upcoming, overdue: false };
  const late = pending.at(-1);
  return late ? { slot: late, overdue: true } : null;
}
