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

import { readDisplay } from './seven.js';
import { parseReading } from './parse.js';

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
  mgdl: [20, 600],                    // the published measuring range, in mg/dL
  mmoll: [1.1, 33.3],                 // and in mmol/L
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
  mgdl: null, mmoll: null,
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
  mgdl: null, mmoll: null,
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

/**
 * Which unit is on the display, and therefore what the number means.
 *
 * This has to be decided before a number is reported, because the same three digits are a normal reading in one unit
 * and an emergency in the other: 5.6 mmol/L is 101 mg/dL, and reading the 5.6 as mg/dL - or 101 as mmol/L - is a
 * factor-of-eighteen error that would be believed. The meter prints its unit on the screen, and that text is the only
 * reliable signal; nothing here reads it yet, so the decision rests on the two things that are measurable, and when
 * neither settles it the answer is `null`, which means refuse. It never falls back to mg/dL.
 *
 * What is measurable:
 *   * a decimal point. This model only shows one in mmol/L mode, so a dot settles it.
 *   * the value against the two published ranges. A whole number inside 20-600 is a mg/dL reading; a whole number
 *     outside it is not a reading this meter can produce, so it is refused rather than forced into either unit.
 */
export function decideUnit(profile, line) {
  if (!profile || profile.kind !== 'G') return { unit: null, reason: 'unit: not a glucose meter' };
  const text = line && line.text != null ? String(line.text) : '';
  if (!text) return { unit: null, reason: 'unit: no number to place' };
  const hasDot = text.includes('.');
  if (profile.decimal === 'mmol-only' && hasDot) {
    const v = Number(text);
    if (profile.mmoll && v >= profile.mmoll[0] && v <= profile.mmoll[1]) return { unit: 'mmol/L', reason: null };
    return { unit: null, reason: 'unit: a dot means mmol/L, but this is outside that range' };
  }
  const v = Number(text);
  if (profile.mgdl && v >= profile.mgdl[0] && v <= profile.mgdl[1]) return { unit: 'mg/dL', reason: null };
  return { unit: null, reason: 'unit: no unit on the display could be read, and this is not a mg/dL value' };
}

/**
 * The whole read for one meter: display -> lines -> a parsed reading -> the model's own veto.
 *
 * One entry point so the model cannot be forgotten: a caller that has a meter and a photo gets a value or a reason, and
 * the reason distinguishes "the picture did not yield a number" from "the meter cannot show what the picture seemed to
 * say", which are different things to tell a person.
 */
export function readMeter(gray, w, h, { model = null, kind = null, reader = 'template', unitSetting = null, ...opts } = {}) {
  const profile = modelFor(model);
  const want = kind || profile.kind || null;
  const got = readDisplay(gray, w, h, { reader, model: profile, ...opts });
  const parsed = parseReading(got.lines, { kind: want });
  if (!parsed.value) return { value: null, reason: parsed.reason, profile, lines: got.lines };
  if (parsed.value.kind === 'G') {
    // The unit decides what the digits mean, and an unknown unit is a refusal rather than a default.
    const line = got.lines.find(l => l.text === parsed.value.raw) || got.lines[0];
    const decided = decideUnit(profile, line);
    if (!decided.unit) return { value: null, reason: decided.reason, profile, lines: got.lines, refused: parsed.value };
    // What the app's own settings say the meter is set to is a free cross-check, the same shape as the kind check: if
    // the display and the setting disagree, one of them is wrong and this is not the place to pick which.
    if (unitSetting && unitSetting !== decided.unit) {
      return { value: null, reason: `unit: the display says ${decided.unit}, the app says the meter is set to ${unitSetting}`, profile, lines: got.lines, refused: parsed.value };
    }
    if (decided.unit !== parsed.value.unit) {
      return { value: null, reason: `unit: the display says ${decided.unit}, the reading says ${parsed.value.unit}`, profile, lines: got.lines, refused: parsed.value };
    }
  }
  const veto = modelRefusal(profile, parsed.value);
  if (veto) return { value: null, reason: `model: ${veto}`, profile, lines: got.lines, refused: parsed.value };
  return { value: parsed.value, reason: null, profile, lines: got.lines };
}
