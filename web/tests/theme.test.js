import test from 'node:test';
import assert from 'node:assert/strict';
import { THEMES, ACCENTS, SIZES, DEFAULTS, contrast, mix, cssVars, normalizeSettings } from '../src/theme.js';

const AAA = 7;
const ge = (a, b, label) => assert.ok(contrast(a, b) >= AAA, `${label}: ${a} on ${b} = ${contrast(a, b).toFixed(2)} (< 7)`);

for (const [tk, t] of Object.entries(THEMES)) {
  test(`theme ${tk}: text/status colours are AAA on bg and card`, () => {
    for (const f of ['text', 'muted', 'ok', 'warn', 'danger']) for (const s of ['bg', 'card']) ge(t[f], t[s], `${tk} ${f}/${s}`);
    for (const f of ['ok', 'danger']) ge(t.onStatus, t[f], `${tk} on-status/${f}`); // text inside success/danger buttons
  });
  for (const a of ACCENTS) test(`theme ${tk} + accent ${a.id}: all pairs AAA`, () => {
    const v = cssVars({ theme: tk, accent: a.id });
    ge(v['--on-accent'], v['--accent'], 'on-accent/accent');       // button text
    ge(v['--accent'], t.card, 'accent text on card');               // accent used as text/icon
    ge(v['--accent'], t.bg, 'accent text on bg');
    ge(t.text, v['--accent-soft'], 'text on accent-soft');           // hero card
    ge(t.muted, v['--accent-soft'], 'muted on accent-soft');
    ge(v['--accent'], v['--accent-soft'], 'accent on accent-soft'); // ring/numbers inside hero
  });
}

test('normalizeSettings rejects garbage and keeps safe defaults', () => {
  assert.deepEqual(normalizeSettings(null), DEFAULTS);
  assert.deepEqual(normalizeSettings({ theme: 'neon', accent: '<script>', size: 'huge', name: '   ' }), DEFAULTS);
  assert.equal(normalizeSettings({ name: 'x'.repeat(50) }).name.length, 20);
  assert.equal(normalizeSettings({ theme: 'dark', accent: 'rose', size: 'xlarge', name: 'تيتا' }).name, 'تيتا');
});

test('cssVars: size maps to px and every var is defined', () => {
  assert.equal(cssVars({ size: 'xlarge' })['--fs'], `${SIZES.xlarge.px}px`);
  for (const v of Object.values(cssVars({}))) assert.ok(v && !String(v).includes('undefined'));
});

test('mix blends endpoints', () => { assert.equal(mix('#000000', '#ffffff', 0), '#000000'); assert.equal(mix('#000000', '#ffffff', 1), '#ffffff'); });
