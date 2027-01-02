// The emergency tile dials a real number or nothing at all (docs/DECISIONS.md ADR-010).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { displayPhone, normalizePhone, resolvePhone, telHref } from '../src/caregiver-phone.js';

const CONFIG = JSON.parse(readFileSync(new URL('../config.json', import.meta.url), 'utf8'));

test('the shipped default is a dialable E.164 number', () => {
  assert.equal(CONFIG.caregiver_phone, '+201093851893');
  assert.equal(telHref(CONFIG.caregiver_phone), 'tel:+201093851893');
});

test('an Egyptian mobile typed locally becomes +20, so it dials abroad too', () => {
  assert.equal(normalizePhone('01093851893'), '+201093851893');
  assert.equal(normalizePhone('0109 385 1893'), '+201093851893');
  assert.equal(normalizePhone('(010) 9385-1893'), '+201093851893');
});

test('international forms', () => {
  assert.equal(normalizePhone('+201093851893'), '+201093851893');
  assert.equal(normalizePhone('+20 109 385 1893'), '+201093851893');
  assert.equal(normalizePhone('00201093851893'), '+201093851893');
});

test('the tile shows the number grouped, so it reads correctly beside Arabic text', () => {
  assert.equal(displayPhone('01093851893'), '+20 10 9385 1893');
  assert.equal(displayPhone('+201093851893'), '+20 10 9385 1893');
  assert.equal(displayPhone('+15551234567'), '+15551234567');   // not Egyptian: leave it exactly as it dials
  assert.equal(displayPhone(''), '');
});

test('nothing usable gives no link at all, never a dead dialer', () => {
  for (const bad of ['', '   ', 'abc', null, undefined, '12', '0', '+']) assert.equal(telHref(bad), '');
});

test('her own choice on this phone wins over the shipped default', () => {
  assert.equal(resolvePhone('', '+201093851893'), '+201093851893');
  assert.equal(resolvePhone('01000000000', '+201093851893'), '+201000000000');
  assert.equal(resolvePhone('junk', '+201093851893'), '+201093851893');   // unparseable: keep the default
  assert.equal(resolvePhone('01000000000', ''), '+201000000000');
});
