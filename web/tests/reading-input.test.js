// The reading boxes: an empty box is missing, not zero, and an Arabic keypad's digits are digits (ADR-015).
import test from 'node:test';
import assert from 'node:assert/strict';
import { missingFields, parseField, toAsciiDigits } from '../src/reading-input.js';

test('an Arabic keypad types ٠١٢٣٤٥٦٧٨٩ and they are the same numbers', () => {
  assert.equal(toAsciiDigits('١٠٧'), '107');
  assert.equal(toAsciiDigits('٧٩'), '79');
  assert.equal(toAsciiDigits('۱۰۷'), '107');           // Persian, which some keyboards produce
  assert.equal(parseField('١٠٧'), 107);
  assert.equal(parseField('٨٥'), 85);
});

test('the separators a phone inserts do not break the number', () => {
  assert.equal(parseField(' 107 '), 107);
  assert.equal(parseField('1,075'), 1075);            // a comma is a thousands separator here, not a decimal point
  assert.equal(parseField('107٫5'), 107.5);           // the Arabic decimal separator is a point
  assert.equal(parseField('١٠٧٫٥'), 107.5);           // the same, with Arabic-Indic digits
});

test('an empty box is missing, never zero', () => {
  assert.equal(parseField(''), null);
  assert.equal(parseField('   '), null);
  assert.equal(parseField(null), null);
  assert.equal(parseField(undefined), null);
});

test('something that is not a number is not quietly turned into one', () => {
  assert.equal(parseField('abc'), null);
  assert.equal(parseField('1O7'), null);               // letter O: a wrong silent value is worse than "not a number"
  assert.equal(parseField('10 7'), 107);               // a space is a separator, not a character
  assert.equal(parseField('-'), null);
});

test('the guard names the box that is empty, in the order she fills them', () => {
  assert.deepEqual(missingFields({ kind: 'BP', sys: 107, dia: 79 }), []);
  assert.deepEqual(missingFields({ kind: 'BP', sys: 107, dia: null }), ['dia']);
  assert.deepEqual(missingFields({ kind: 'BP', sys: null, dia: 79 }), ['sys']);
  assert.deepEqual(missingFields({ kind: 'BP', sys: null, dia: null }), ['sys', 'dia']);
  assert.deepEqual(missingFields({ kind: 'G', glu: 110 }), []);
  assert.deepEqual(missingFields({ kind: 'G', glu: null }), ['glu']);
});

test('her reading, typed either way, is complete and inside the range', () => {
  const typed = { sys: parseField('١٠٧'), dia: parseField('٧٩') };
  assert.deepEqual(typed, { sys: 107, dia: 79 });
  assert.deepEqual(missingFields({ kind: 'BP', ...typed }), []);
});
