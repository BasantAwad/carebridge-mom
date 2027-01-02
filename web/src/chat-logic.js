// The offline half of the chat (docs/DECISIONS.md ADR-016).
//
// The server owns the guard rails: it is the only place a search can be asked for, and it refuses medical, dose and
// number questions before a query is ever built. This module is what the phone answers with no network at all: the
// same refusals (so a medical question is never answered from the phone's own copy), and the questions the logged
// data already answers. Anything else is `{kind:'server'}` and the screen says plainly that it needs a connection.
//
// The word lists below are generated from backend/app/chat.py, so the two can never drift apart.

export const GUARD_WORDS = ["وجع", "الم", "دوخه", "دوار", "صداع", "ترجيع", "اسهال", "حراره", "سخونيه", "تعبان", "تعبانه", "حاسس", "حاسه", "وقعت", "اغمى", "اتنفس", "بتنفس", "صدري", "قلبي", "رجلي", "ركبتي", "ضغطي", "سكري", "سكر", "ضغط", "نبض", "دوا", "دوايا", "ادويه", "جرعه", "قرص", "اقراص", "حبه", "كبسوله", "فيتامين", "انسولين", "مرهم", "قطره", "اخد", "اخدها", "ازود", "ازيد", "اقلل", "اوقف", "اغير", "ابطل", "ينفع", "علاج", "تشخيص", "مرض", "دكتور", "دوا ماما", "روشته", "تحليل", "اشعه", "مستشفى", "عياده", "ماما", "امي", "والدتي", "ست الكل", "صحتها", "حالتها", "عندها", "بتاخد", "قياسها", "قياساتها"];

export const URGENT_WORDS = ["وقعت", "اغمى", "مش قادره اتنفس", "مش قادر اتنفس", "وجع في صدري", "مش شايفه"];

import { T } from './i18n.js';
import { TZ, nextDue, progress, todaySlots } from './ui-logic.js';

/** Folds a question to the letters the guards compare: no harakat, no tatweel, one form of alef/ya/ta-marbuta, and
 *  Western digits (she types ٠-٩ on an Arabic keypad). Mirrors _norm in backend/app/chat.py. */
export const norm = text => String(text || '')
  .toLowerCase()
  .replace(/[\u064B-\u0652\u0640]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
  .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06f0));

export const DIGITS = /\d{2,}/;

/** Why this question must not be answered or searched, or null when it may go on. Mirrors refusal() in
 *  backend/app/chat.py: an emergency first, then anything medical, then a number, then a medication name. */
export function guardReason(text, medNames = []) {
  const n = norm(text);
  if (!n.trim()) return 'empty';
  if (URGENT_WORDS.some(w => n.includes(norm(w)))) return 'urgent';
  if (GUARD_WORDS.some(w => n.includes(norm(w)))) return 'medical';
  if (DIGITS.test(n)) return 'numbers';
  for (const name of medNames) {
    for (const part of norm(name).split(/\s+/)) {
      if (part.length >= 4 && n.includes(part)) return 'medication';
    }
  }
  return null;
}

const DOSE = ['دوا', 'ادويه', 'جرعه', 'حبوب'];
const hasAny = (n, words) => words.some(w => n.includes(norm(w)));

/** The newest reading already on the phone, or null. `measurements` is the local store, so this works with no network. */
export function lastReading(measurements = []) {
  let best = null, bestAt = -Infinity;
  for (const m of measurements || []) {
    const at = Date.parse(m.measured_at_utc || m.taken_at_utc || '');
    if (!Number.isFinite(at) || at <= bestAt) continue;
    best = m; bestAt = at;
  }
  if (!best) return null;
  return {
    at: best.measured_at_utc || best.taken_at_utc,
    type: best.metric_type === 'BLOOD_PRESSURE' ? 'BP' : 'GLUCOSE',
    sys: best.primary_value, dia: best.secondary_value, pulse: best.pulse_bpm,
    value: best.primary_value, unit: best.unit || (best.metric_type === 'BLOOD_PRESSURE' ? 'mmHg' : 'mg/dL'),
  };
}

const fill = (s, o) => String(s).replace(/\{(\w+)\}/g, (m, k) => (o[k] ?? m));
// latn digits, like the reading itself: one number in one sentence, not two number systems
const clockOf = iso => new Date(iso).toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit', numberingSystem: 'latn', timeZone: TZ });
const dayOf = iso => new Date(iso).toLocaleDateString('ar-EG', { day: 'numeric', month: 'numeric', timeZone: TZ });
const sameDay = (a, b) => dayOf(a) === dayOf(b.toISOString());

/** "النهاردة الساعة ٩:١٥ م" or "٢٧/٨ الساعة ٩:١٥ م". */
export function whenText(iso, now = new Date()) {
  if (!iso || !Number.isFinite(Date.parse(iso))) return '';
  return fill(sameDay(iso, now) ? T.chatToday : T.chatOlder, { d: dayOf(iso), t: clockOf(iso) });
}

function readingAnswer(measurements, now) {
  const r = lastReading(measurements);
  if (!r) return { kind: 'answer', reply: T.chatNoReading };
  const when = whenText(r.at, now);
  if (r.type === 'BP') {
    const v = r.pulse ? `${r.sys}/${r.dia}، ${fill(T.chatPulse, { p: r.pulse })}` : `${r.sys}/${r.dia}`;
    return { kind: 'answer', reply: fill(T.chatLastBP, { v, when }) };
  }
  return { kind: 'answer', reply: fill(T.chatLastGlucose, { v: `${r.value} ${r.unit}`, when }) };
}

function doseAnswer(meds, schedules, logs, now) {
  const slots = todaySlots(meds, schedules, logs, now);
  if (!slots.length) return { kind: 'answer', reply: T.chatNoDoses };
  const prog = progress(slots), nxt = nextDue(slots, now);
  const name = s => s.med.name_ar || s.med.name_en || '';
  if (!nxt) return { kind: 'answer', reply: `${T.chatAllDone} ${fill(T.chatProgress, { taken: prog.taken, total: prog.total })}` };
  const line = fill(nxt.overdue ? T.chatOverdueDose : T.chatNextDose, { med: name(nxt.slot), t: nxt.slot.time });
  return { kind: 'answer', reply: `${line} ${fill(T.chatProgress, { taken: prog.taken, total: prog.total })}` };
}

/**
 * What the phone can answer with no server and no network: the questions her own log answers, and the refusals that
 * must not depend on a connection. Anything else is `{kind:'server'}` and the screen says it needs one.
 *
 * Order mirrors turn() in backend/app/chat.py: the log's own questions first (so "آخر قراءة ضغط" is answered, not
 * refused for the word ضغط), then the guards, then everything else.
 */
export function localAnswer(text, { meds = [], schedules = [], logs = [], measurements = [], now = new Date() } = {}) {
  const n = norm(text);
  const medNames = (meds || []).map(m => m.name_ar || m.name_en || '').filter(Boolean);

  if (hasAny(n, ['اخر قراءه', 'اخر قياس', 'اخر قراءات', 'اخر ضغط', 'اخر سكر', 'قراءه الضغط', 'قراءه السكر',
    'الضغط بتاعي', 'السكر بتاعي', 'الضغط كام', 'السكر كام', 'last reading'])) return readingAnswer(measurements, now);

  if (hasAny(n, DOSE) && hasAny(n, ['امتي', 'الجاي', 'الجي', 'بعد', 'ميعاد', 'next'])) return doseAnswer(meds, schedules, logs, now);
  if (hasAny(n, DOSE) && hasAny(n, ['النهارده', 'كام', 'فاضل', 'خدت', 'كل'])) return doseAnswer(meds, schedules, logs, now);

  const why = guardReason(text, medNames);
  if (why === 'urgent') return { kind: 'refused', reason: why, reply: T.chatUrgent };
  if (why) return { kind: 'refused', reason: why, reply: T.chatRefused };

  if (hasAny(n, ['مين انت', 'مين انتي', 'انت مين', 'انتي مين', 'اسمك'])) return { kind: 'answer', reply: T.chatWho };
  if (hasAny(n, ['شكرا', 'متشكره', 'thanks'])) return { kind: 'answer', reply: T.chatThanks };
  if (hasAny(n, ['السلام عليكم', 'ازيك', 'ازيكي', 'صباح الخير', 'مساء الخير'])) return { kind: 'answer', reply: T.chatGreet };

  return { kind: 'server' };
}
