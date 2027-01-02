// What meter is this, and therefore what can its display possibly say.
//
// A generic seven-segment reader has to treat every number as possible: one to four digits, a decimal point maybe, a
// second number maybe. That generality is where two of this project's worst answers came from - a three-digit glucose
// reading taken as two digits, and a monitor's pulse offered as a glucose value. Once the device is known, those stop
// being guesses: the GLM-74 shows 20-600 mg/dL or 1.1-33.3 mmol/L and nothing else, so four digits is not a reading and
// a dot means the meter is in mmol/L mode; the Omron M2 Basic shows three stacked rows, so one row is not a pressure.
//
// Where the facts come from is recorded on each profile, and `confirmed` says how strong the evidence is:
//   'manual'       - the device's own user manual
//   'manufacturer' - the manufacturer's published specification for this model
//   'photographs'  - what the family's own photographs of this device show
//   'inference'    - follows from the above but is not stated by any source (marked, never presented as confirmed)
//
// The GLM-74's own manual is NOT among the sources: YASEE publishes manuals for the GLM-73, GLM-76 and GLM-77 on their
// support page and not for the GLM-74 (checked 2027-01-02), so anything that would have come from it is either marked
// inference or left out.

/** The 3G meter this family owns, sold in Egypt under the 3G brand and made by Qingdao YASEE as the GLM-74. */
export const GLM74 = {
  id: 'GLM-74',
  label: '3G / YASEE GLM-74 glucose meter',
  kind: 'G',
  rows: 1,
  maxDigits: 3,                       // 600 mg/dL and 33.3 mmol/L are both three digits; four is not a reading
  minDigits: 2,                       // 20 mg/dL is the lowest number it prints; a single digit is a misread
  decimal: 'mmol-only',               // mg/dL values are whole numbers 20-600
  units: ['mg/dL', 'mmol/L'],
  states: ['Lo', 'Hi', 'ket'],        // Lo and the ketone flag are on this display; see the photographs
  facts: [
    ['Measuring range 20-600 mg/dL or 1.1-33.3 mmol/L', 'manufacturer'],
    ['2x AAA, 0.8 uL sample, 5 s, 180 memories with date and time', 'manufacturer'],
    ['The display draws a large 3-digit field, the unit "mg/dL", a Keto flag and a date/time line', 'photographs'],
    ['A Lo screen is a state, not a number: there is no number to read', 'photographs'],
    ['The decimal point appears only in mmol/L mode', 'inference'],
    ['A reading is right-aligned in the 3-digit field', 'photographs'],
  ],
};

/** The Omron M2 Basic the family owns: three stacked rows, no decimal point, no glucose. */
export const HEM7120E = {
  id: 'HEM-7120-E',
  label: 'Omron M2 Basic HEM-7120-E blood pressure monitor',
  kind: 'BP',
  rows: 3,
  maxDigits: 3,
  minDigits: 2,
  decimal: 'never',
  units: ['mmHg'],
  states: ['E', 'Err'],               // the display can show an error code instead of numbers
  facts: [
    ['Systolic over diastolic, pulse below, each on its own row', 'photographs'],
    ['No decimal point anywhere on this display', 'photographs'],
    ['Three rows of digits: 3/3/2 in the photographs taken', 'photographs'],
  ],
};

/** Any meter this project has not identified: the reader keeps every option open, which is what it did before. */
export const GENERIC = {
  id: 'generic',
  label: 'unknown meter',
  kind: null,
  rows: null,
  maxDigits: 4,
  minDigits: 1,
  decimal: 'maybe',
  units: [],
  states: [],
  facts: [['Nothing is known about an unidentified meter, so nothing is ruled out', 'inference']],
};

export const MODELS = { 'GLM-74': GLM74, 'HEM-7120-E': HEM7120E, generic: GENERIC };

/** A profile by id, by the names people use for these two devices, or the generic one. */
export function modelFor(id) {
  if (!id) return GENERIC;
  if (typeof id === 'object') return id;
  const key = String(id).trim();
  if (MODELS[key]) return MODELS[key];
  const upper = key.toUpperCase();
  if (upper.includes('GLM-74') || upper.includes('GLM74') || upper.includes('3G')) return GLM74;
  if (upper.includes('HEM-7120') || upper.includes('M2 BASIC') || upper.includes('OMRON')) return HEM7120E;
  return GENERIC;
}

/**
 * What this profile says about a number the reader has produced. Returns a reason string when the model rules the
 * number out, and null when it is allowed. This is a *narrowing* check: it can only ever remove a reading, never add
 * one, so a wrong profile cannot invent a number - the worst it can do is refuse one.
 */
export function modelRefusal(profile, value) {
  if (!profile || !value) return null;
  if (profile.kind && value.kind && value.kind !== profile.kind) {
    return `kind: this meter is a ${profile.kind === 'G' ? 'glucose meter' : 'blood pressure monitor'}`;
  }
  // Each number on its own, never the whole line: a pressure reading's raw text is "117/88 84", which is seven digits
  // and would fail a three-digit limit that every one of those numbers passes.
  const numbers = value.kind === 'BP'
    ? [value.sys, value.dia, value.pulse].filter(n => n != null)
    : [value.glucose != null ? value.raw ?? value.glucose : null].filter(n => n != null);
  for (const n of numbers) {
    const digits = String(n).replace(/[^0-9]/g, '').length;
    if (!digits) continue;
    if (digits > profile.maxDigits) return `digits: ${digits} is more than this meter can show (${profile.maxDigits})`;
    if (digits < profile.minDigits) return `digits: ${digits} is fewer than this meter can show (${profile.minDigits})`;
  }
  if (profile.decimal === 'never' && value.raw != null && String(value.raw).includes('.')) {
    return 'decimal: this meter never shows a decimal point';
  }
  if (profile.decimal === 'mmol-only' && value.raw != null && String(value.raw).includes('.') && value.unit === 'mg/dL') {
    return 'decimal: a dot means this meter is in mmol/L mode, not mg/dL';
  }
  return null;
}
