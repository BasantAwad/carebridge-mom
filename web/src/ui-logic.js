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

/** Next thing to do: the OLDEST dose still pending and overdue, otherwise the next one coming.
 * Showing the next dose while an earlier one is unlogged hides the dose she actually missed. */
export function nextDue(slots, now = new Date()) {
  const nowMin = localMinutes(now), pending = slots.filter(s => s.status === 'PENDING');
  const overdue = pending.find(s => s.minutes < nowMin);   // slots arrive sorted by time: oldest first
  if (overdue) return { slot: overdue, overdue: true };
  const upcoming = pending.find(s => s.minutes >= nowMin);
  return upcoming ? { slot: upcoming, overdue: false } : null;
}

/** Did the SOS actually leave the phone? "Sent" may only be said when the outbox is empty afterwards. */
export const sosDelivered = r => !!(r && r.sent > 0 && !r.pending && !r.offline && !r.status);

/** Maps a server rejection code ("rejected:<reason>[:detail]") to plain Arabic. Unknown codes get a generic line (never raw codes to the patient). */
const REJECT_AR = {
  out_of_physiological_range: 'القراءة خارج الحدود المنطقية', missing_diastolic: 'ناقص الرقم الصغير في الضغط', bad_metric: 'نوع القياس مش معروف',
  slot_already_resolved: 'الجرعة دي اتسجلت قبل كده', patient_cannot_edit_existing_medication: 'تعديل الدواء من ابنك بس', caregiver_only: 'ده من ابنك بس',
  unknown_medication: 'الدواء ده مش موجود', bad_time: 'الميعاد مش مظبوط', unknown_entity: 'نوع غير معروف', missing_field: 'بيانات ناقصة',
  too_early: 'لسه ميعاد الجرعة دي ما جاش', bad_slot_time: 'ميعاد الجرعة مش مفهوم', duplicate_slot: 'الجرعة دي مسجلة قبل كده',
};
export const rejectReasonAr = code => REJECT_AR[String(code || '').split(':')[1]] || 'السيرفر ما قبلش التسجيل';

/** Age of an ISO timestamp as Arabic text via the given T-like formatters; null/invalid => never. */
export function ageText(iso, now, t) {
  const ms = iso ? now - new Date(iso).getTime() : NaN;
  if (!Number.isFinite(ms) || ms < 0) return t.never;
  const m = Math.floor(ms / 60000);
  if (m < 1) return t.justNow;
  if (m < 60) return t.agoMin(m);
  if (m < 1440) return t.agoHr(Math.floor(m / 60));
  return t.agoDay(Math.floor(m / 1440));
}

export const DAY_KEYS = ['1', '2', '3', '4', '5', '6', '7']; // ISO: 1=Mon..7=Sun, matches backend days_of_week
/** Toggle a day in "1,2,3" string; keeps order, never empties (at least one day). */
export function toggleDay(csv, day) {
  const set = new Set(String(csv || '').split(',').filter(Boolean));
  if (set.has(day)) { if (set.size > 1) set.delete(day); } else set.add(day);
  return DAY_KEYS.filter(d => set.has(d)).join(',');
}
