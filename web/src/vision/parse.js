// Which number on the display is which. The decoder in seven.js turns pixels into numbers; this decides whether they
// are a blood pressure (top number systolic, the one under it diastolic, the small one the pulse) or a glucose value,
// and refuses when the picture does not say so clearly.
//
// The rule that keeps this honest: the reader is told what she is logging (the form already asks ضغط or سكر), and it
// only ever fills fields for that kind. A systolic pressure must never be offered as a glucose value, and a number
// outside the physiological bounds in shared/thresholds.default.json is not a reading - it is a misread.
//
// Pure functions, no DOM: node --test covers them and the accuracy harness measures them.
import { LINE_MIN_CONF } from './seven.js';

/** Physiological bounds, same intent and same numbers as shared/thresholds.default.json valid_range. */
export const BOUNDS = {
  sys: [40, 300], dia: [20, 200], pulse: [25, 250],
  glucose_mgdl: [20, 700], glucose_mmoll: [1.1, 33.3],
};

/** mmol/L -> mg/dL. The app records mg/dL (app.js), so a meter set to mmol/L is converted and shown both ways. */
export const MMOLL_TO_MGDL = 18.0182;

const inRange = (v, [lo, hi]) => Number.isFinite(v) && v >= lo && v <= hi;

/** Two numbers stacked, the upper one bigger: a monitor's SYS over DIA. */
function bloodPressure(lines) {
  const pairs = [];
  for (const a of lines) {
    for (const b of lines) {
      if (a === b || a.y0 >= b.y0) continue;                       // a must sit above b
      const ratio = a.h / b.h;
      if (ratio < 0.72 || ratio > 1.4) continue;                   // same size: one display, two lines
      if (b.y0 - a.y1 > 1.2 * a.h) continue;                       // too far apart to be one reading
      if (a.digits < 2 || a.digits > 3 || b.digits < 2 || b.digits > 3) continue;
      if (!inRange(a.value, BOUNDS.sys) || !inRange(b.value, BOUNDS.dia)) continue;
      if (!(a.value > b.value)) continue;                          // systolic is always the larger number
      pairs.push({ a, b, score: Math.min(a.conf, b.conf) * Math.min(a.h, b.h) });
    }
  }
  if (!pairs.length) return null;
  pairs.sort((p, q) => q.score - p.score);
  const { a, b } = pairs[0];
  // A pulse, if the meter shows one: smaller than either pressure, in its own range, and not a repeat of them.
  const pulse = lines
    .filter(l => l !== a && l !== b && l.h < 0.85 * Math.min(a.h, b.h) && inRange(l.value, BOUNDS.pulse))
    .filter(l => l.value !== a.value && l.value !== b.value)
    .sort((p, q) => q.conf - p.conf)[0];
  return {
    kind: 'BP', sys: a.value, dia: b.value, pulse: pulse ? pulse.value : null,
    conf: Math.min(a.conf, b.conf), raw: `${a.text}/${b.text}${pulse ? ' ' + pulse.text : ''}`,
  };
}

/** The one big number on a glucose meter. */
function glucose(lines) {
  const usable = lines.filter(l => l.digits >= 1 && l.digits <= 4);
  if (!usable.length) return null;
  const tallest = Math.max(...usable.map(l => l.h));
  // The reading is the biggest thing on the screen. If something else is nearly as big, this is not a glucose meter
  // layout and we do not guess which number she meant.
  const main = usable.filter(l => l.h === tallest).sort((p, q) => q.conf - p.conf)[0];
  // A glucose meter shows ONE number. A second number of the same size means this is a monitor showing a pressure,
  // or a screen this reader does not understand, and reading the top number as sugar would be a dangerous guess.
  const rivals = usable.filter(l => l !== main && l.h > 0.72 * tallest && l.value !== main.value);
  if (rivals.length) return null;
  if (main.decimal) {
    if (!inRange(main.value, BOUNDS.glucose_mmoll)) return null;
    return { kind: 'G', glucose: Math.round(main.value * MMOLL_TO_MGDL), unit: 'mg/dL',
      read: { value: main.value, unit: 'mmol/L' }, conf: main.conf, raw: main.text };
  }
  if (!inRange(main.value, BOUNDS.glucose_mgdl)) return null;
  // A whole number is mg/dL *because the dot is the only thing that says otherwise*, and that assumption is checked
  // against the model's published range by decideUnit() in models.js before the value is ever reported.
  return { kind: 'G', glucose: main.value, unit: 'mg/dL', conf: main.conf, raw: main.text };
}

/**
 * @param lines  what seven.js read, best first
 * @param kind   'BP' or 'G' when the form already knows; omit to let the photo decide
 * @returns {{value: object|null, reason: string|null}}  value null = abstained, with a reason code the UI explains
 */
export function parseReading(lines, { kind, minConf = LINE_MIN_CONF } = {}) {
  const usable = (lines || []).filter(l => l && l.conf >= minConf && l.digits >= 1);
  if (!usable.length) return { value: null, reason: 'no-number' };
  if (kind === 'BP') {
    const bp = bloodPressure(usable);
    return bp ? { value: bp, reason: null } : { value: null, reason: 'no-pressure-pair' };
  }
  if (kind === 'G') {
    const g = glucose(usable);
    return g ? { value: g, reason: null } : { value: null, reason: 'no-glucose-number' };
  }
  const bp = bloodPressure(usable);
  if (bp) return { value: bp, reason: null };
  const g = glucose(usable);
  return g ? { value: g, reason: null } : { value: null, reason: 'ambiguous' };
}
