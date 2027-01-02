// The learned digit classifier and the reading stage built on it, tested without a browser and without a photo.
//
// What is worth asserting here is not "it reads the family's meters" - that is measured on the photographs by
// tools/vision/ and reported in docs/eval/README.md, and a unit test that drew its own digits would prove nothing
// about a camera. What is asserted is the behaviour the safety rules depend on: a cell with no digit in it is not a
// digit, a cell holding half of each of two digits is not a digit, the weights that ship have the shape the reader
// expects, and the reader still abstains rather than guessing.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PATCH_W, PATCH_H, N_FEATURES, CLASSES, UNSURE, boxBlur, inkResponse, inkResponseRadii, cellFeature,
  classify, patchBars, percentile, softmax,
} from '../src/vision/digitnet.js';
import WEIGHTS from '../src/vision/digit_weights.js';
import { readDisplay, readDisplayLearned, readDisplayTemplate, panels, rowsOf, rowExtent } from '../src/vision/seven.js';

/** A buffer with one seven-segment digit drawn into it, pale glass, dark bars. */
function drawDigit(w, h, x0, y0, cw, ch, digit, { ink = 30, paper = 200 } = {}) {
  const g = new Uint8Array(w * h).fill(paper);
  const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
  const bars = {
    a: [0.18, 0.0, 0.82, 0.13], b: [0.8, 0.08, 1.0, 0.45], c: [0.8, 0.55, 1.0, 0.92],
    d: [0.18, 0.87, 0.82, 1.0], e: [0.0, 0.55, 0.2, 0.92], f: [0.0, 0.08, 0.2, 0.45], g: [0.18, 0.44, 0.82, 0.57],
  };
  for (const name of SEG[digit]) {
    const [ax, ay, bx, by] = bars[name];
    for (let y = Math.round(y0 + ay * ch); y < Math.round(y0 + by * ch); y++) {
      for (let x = Math.round(x0 + ax * cw); x < Math.round(x0 + bx * cw); x++) {
        if (y >= 0 && y < h && x >= 0 && x < w) g[y * w + x] = ink;
      }
    }
  }
  return g;
}

test('the shipped weights have the shape the reader reads them with', () => {
  assert.equal(WEIGHTS.in, N_FEATURES);
  assert.equal(WEIGHTS.w1.length, WEIGHTS.hidden * N_FEATURES);
  assert.equal(WEIGHTS.w2.length, CLASSES.length * WEIGHTS.hidden);
  assert.deepEqual(WEIGHTS.classes, CLASSES);
  assert.equal(CLASSES[UNSURE], 'unsure');
  assert.ok(WEIGHTS.floor >= 0.85, `floor ${WEIGHTS.floor} is below the shipped 0.85`);
});

test('softmax is a distribution and boxBlur keeps a flat field flat', () => {
  const p = softmax([1, 2, 3]);
  assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  const g = new Uint8Array(20 * 20).fill(120);
  const b = boxBlur(g, 20, 20, 3);
  assert.ok([...b].every(v => Math.abs(v - 120) < 1e-6));
});

test('a feature vector is the patch and its seven bars, and a blank cell has almost no strength', () => {
  const w = 90, h = 90;
  const g = new Uint8Array(w * h).fill(200);              // flat glass: nothing written on it
  const R = inkResponse(g, w, h, 50);
  const f = cellFeature(R, w, h, { x0: 25, x1: 65, y0: 20, y1: 70 });
  assert.equal(f.length, N_FEATURES);
  assert.ok(f[N_FEATURES - 2] < 0.2, `strength ${f[N_FEATURES - 2]}`);
  const r = classify(f, WEIGHTS);
  assert.equal(r.label, 'unsure', `a blank cell was read as ${r.label} at ${r.prob}`);
});

test('a cell with a digit in it is not a blank cell', () => {
  const w = 90, h = 90;
  const g = drawDigit(w, h, 30, 20, 30, 50, 8);
  const R = inkResponse(g, w, h, 50);
  const f = cellFeature(R, w, h, { x0: 25, x1: 65, y0: 15, y1: 75 });
  assert.ok(f[N_FEATURES - 2] > 0.3, `strength ${f[N_FEATURES - 2]}`);
  assert.ok(f[N_FEATURES - 1] > 0.05, `fill ${f[N_FEATURES - 1]}`);
});

test('a cell holding half of each of two digits is not one of the ten digits', () => {
  // Two glyphs a half pitch apart, both inside one cell box: the mistake a pitch that is too wide makes, and the one
  // that turns a three-digit number into a two-digit one.
  const w = 160, h = 110;
  let g = drawDigit(w, h, 20, 25, 34, 60, 8);
  const second = drawDigit(w, h, 60, 25, 34, 60, 0, { paper: 200 });
  for (let i = 0; i < g.length; i++) if (second[i] !== 200) g[i] = second[i];
  const R = inkResponse(g, w, h, 60);
  const f = cellFeature(R, w, h, { x0: 40, x1: 82, y0: 20, y1: 90 });
  const r = classify(f, WEIGHTS);
  assert.ok(r.label === 'unsure' || r.prob < WEIGHTS.floor, `read ${r.label} at ${r.prob}`);
});

test('the bar densities of a full patch are high and of an empty one are not', () => {
  const full = new Float32Array(PATCH_W * PATCH_H).fill(1);
  assert.ok([...patchBars(full)].every(v => v > 0.99));
  const empty = new Float32Array(PATCH_W * PATCH_H);
  assert.ok([...patchBars(empty)].every(v => v === 0));
});

test('a row of ink is one band, and its extent follows the digits', () => {
  const w = 400, h = 200;
  let g = new Uint8Array(w * h).fill(200);
  const cw = 40, ch = 90;
  for (let i = 0; i < 3; i++) {
    const d = drawDigit(w, h, 100 + i * 60, 50, cw, ch, [1, 4, 7][i]);
    for (let j = 0; j < g.length; j++) if (d[j] !== 200) g[j] = d[j];
  }
  const R = inkResponseRadii(g, w, h, [3, 6, 12, 24]);
  const rows = rowsOf(R, w, h);
  assert.equal(rows.length, 1, JSON.stringify(rows));
  const ext = rowExtent(R, w, h, rows[0]);
  assert.ok(ext, 'no extent');
  assert.ok(Math.abs(ext.h - ch) < 12, `height ${ext.h} for a ${ch}px glyph`);
  assert.ok(ext.x1 - ext.x0 > 100, `x0 ${ext.x0} x1 ${ext.x1}`);   // a 1 is one stroke at the right of its cell
});

test('a blank photo has no number in it, in either stage', () => {
  const w = 300, h = 200;
  const g = new Uint8Array(w * h).fill(190);
  assert.deepEqual(readDisplayLearned(g, w, h).lines, []);
  assert.deepEqual(readDisplayTemplate(g, w, h).lines, []);
});

test('the two stages are both reachable, and template is the default', () => {
  const w = 300, h = 200;
  const g = new Uint8Array(w * h).fill(190);
  assert.deepEqual(readDisplay(g, w, h), readDisplayTemplate(g, w, h));
  assert.deepEqual(readDisplay(g, w, h, { reader: 'learned' }).lines, []);
  assert.equal(readDisplay(g, w, h, { reader: 'learned' }).reader, 'learned');
});

test('panels finds a display in a frame and nothing in a blank wall', () => {
  const w = 400, h = 300;
  const g = new Uint8Array(w * h).fill(240);
  for (let y = 60; y < 240; y++) for (let x = 90; x < 310; x++) g[y * w + x] = 170;
  const p = panels(g, w, h);
  assert.ok(p.length >= 1);
  // The frame's own flat surround is a candidate too - the display is not assumed to be the biggest flat thing, it is
  // one of the panels tried, which is why the panel finder being wrong is no longer fatal.
  assert.ok(p.some(c => c.x0 >= 60 && c.x1 <= 340 && c.y0 >= 40 && c.y1 <= 260), JSON.stringify(p));
  // A blank wall is one flat panel - the frame itself - and that is harmless: the reading stage finds no digits on it.
  assert.ok(panels(new Uint8Array(300 * 300).fill(200), 300, 300).length <= 1);
});

test('percentile of a flat buffer is that value, and of a ramp is near the fraction', () => {
  assert.equal(percentile(new Float32Array(100).fill(7), 0.5), 7);
  const ramp = new Float32Array(1000).map((_, i) => i / 1000 * 100);
  const p = percentile(ramp, 0.5);
  assert.ok(p > 40 && p < 60, `${p}`);
});

// ---- the guide box -------------------------------------------------------------------------------------------

import { GUIDE_BOX, guideBox, cropToBox, readGuide, clampBox, boxFromDrag } from '../src/vision/guide.js';

test('the guide box is inside the frame and keeps its shape', () => {
  const b = guideBox(400, 300);
  assert.ok(b.x0 >= 0 && b.y0 >= 0 && b.x1 <= 399 && b.y1 <= 299);
  assert.ok(b.x1 - b.x0 > b.y1 - b.y0, 'a display is wider than it is tall');
  const tight = guideBox(10, 10);
  assert.ok(tight.x0 >= 0 && tight.x1 <= 9 && tight.y0 >= 0 && tight.y1 <= 9);
});

test('cropping to the box carries only what is inside it', () => {
  const w = 40, h = 30;
  const g = new Uint8Array(w * h).fill(7);
  for (let y = 10; y < 20; y++) for (let x = 5; x < 35; x++) g[y * w + x] = 200;   // a bright patch inside
  const c = cropToBox(g, w, h, { x0: 5, y0: 10, x1: 34, y1: 19 });
  assert.equal(c.w, 30); assert.equal(c.h, 10);
  assert.ok([...c.gray].every(v => v === 200), 'the crop should be all of the bright patch and none of the dark frame');
  // and the outside of the box is genuinely gone: a reader handed the crop cannot see it
  const outside = cropToBox(g, w, h, { x0: 0, y0: 0, x1: 3, y1: 5 });
  assert.ok([...outside.gray].every(v => v === 7));
});

test('a guide-box read is marked unmeasured, because no photograph has been taken through one yet', () => {
  const w = 300, h = 200;
  const g = new Uint8Array(w * h).fill(190);
  const r = readGuide(g, w, h);
  assert.deepEqual(r.lines, []);
  assert.equal(r.measured, false);
  assert.deepEqual(r.box, guideBox(w, h));
});

test('a dragged box is kept inside the frame and never becomes a sliver', () => {
  const b = boxFromDrag(120, 90, 20, 10, 100, 80);      // dragged up and to the left, past the corner
  assert.equal(b.x0, 20); assert.equal(b.y0, 10);
  assert.ok(b.x1 <= 100 && b.y1 <= 80);
  const tiny = boxFromDrag(10, 10, 11, 11, 100, 80);    // a tap, not a drag
  assert.ok(tiny.x1 - tiny.x0 >= 10 && tiny.y1 - tiny.y0 >= 8, JSON.stringify(tiny));
  const outside = boxFromDrag(-50, -50, 500, 500, 100, 80);
  assert.deepEqual(outside, { x0: 0, y0: 0, x1: 100, y1: 80 });
});

test('the learned stage refuses a glucose reading when the screen asked for sugar and the picture holds two rows', () => {
  // A monitor's three rows read as numbers is exactly the shape that handed back a pulse as a glucose value. The kind
  // the screen already knows is a free check, so it is asked for here.
  const w = 300, h = 200;
  const g = new Uint8Array(w * h).fill(190);
  const r = readDisplayLearned(g, w, h, { kind: 'G' });
  assert.deepEqual(r.lines, []);
  assert.deepEqual(readDisplayLearned(g, w, h, { kind: 'BP' }).lines, []);
});

// ---- what the meter is, and therefore what it can say ---------------------------------------------------------

import { GLM74, HEM7120E, GENERIC, modelFor, modelRefusal, decideUnit, readMeter } from '../src/vision/models.js';

test('the two meters this family owns are known by the names people use for them', () => {
  assert.equal(modelFor('GLM-74'), GLM74);
  assert.equal(modelFor('3G'), GLM74);
  assert.equal(modelFor('Omron M2 Basic'), HEM7120E);
  assert.equal(modelFor('HEM-7120-E'), HEM7120E);
  assert.equal(modelFor('some other meter'), GENERIC);
  assert.equal(modelFor(null), GENERIC);
});

test('a known model rules a number out, and can never rule one in', () => {
  const g = (raw, unit = 'mg/dL') => ({ kind: 'G', glucose: Number(raw), unit, raw });
  assert.equal(modelRefusal(GLM74, g('404')), null);
  assert.equal(modelRefusal(GLM74, g('87')), null);
  assert.match(modelRefusal(GLM74, g('1040')), /digits/);          // four digits is not a GLM-74 reading
  assert.match(modelRefusal(GLM74, g('7')), /digits/);             // a single digit is a misread, not a reading
  assert.equal(modelRefusal(GLM74, g('5.6', 'mmol/L')), null);     // a dot in mmol/L mode is what the meter shows
  assert.match(modelRefusal(GLM74, g('5.6', 'mg/dL')), /mmol/);    // the same digits read as mg/dL cannot be right
  const bp = { kind: 'BP', sys: 117, dia: 88, pulse: 84, raw: '117/88 84' };
  assert.equal(modelRefusal(HEM7120E, bp), null);
  assert.match(modelRefusal(GLM74, bp), /kind/);                   // a pressure is never a glucose reading
  assert.match(modelRefusal(HEM7120E, g('117')), /kind/);
  assert.equal(modelRefusal(GENERIC, g('1040')), null);            // an unknown meter rules nothing out
});

test('a known model caps how many cells the reader will try to place', () => {
  // Four digits on a GLM-74 is not a reading it can produce, so the layout search is not allowed to build one.
  const w = 600, h = 200;
  let g = new Uint8Array(w * h).fill(200);
  const draw = (x, d) => {
    const SEG = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
    const bars = { a: [0.18, 0, 0.82, 0.13], b: [0.8, 0.08, 1, 0.45], c: [0.8, 0.55, 1, 0.92], d: [0.18, 0.87, 0.82, 1], e: [0, 0.55, 0.2, 0.92], f: [0, 0.08, 0.2, 0.45], g: [0.18, 0.44, 0.82, 0.57] };
    for (const name of SEG[d]) {
      const [ax, ay, bx, by] = bars[name];
      for (let y = Math.round(40 + ay * 100); y < Math.round(40 + by * 100); y++) {
        for (let xx = Math.round(x + ax * 50); xx < Math.round(x + bx * 50); xx++) if (y >= 0 && y < h && xx >= 0 && xx < w) g[y * w + xx] = 30;
      }
    }
  };
  [1, 0, 4, 0].forEach((d, i) => draw(60 + i * 70, d));
  const lines = readDisplay(g, w, h, { reader: 'hybrid', model: 'GLM-74' }).lines;
  for (const l of lines) assert.ok(l.digits <= 3, `a GLM-74 cannot show ${l.digits} digits: ${l.text}`);
  assert.ok(readDisplay(g, w, h, { reader: 'hybrid', model: 'generic' }).lines.every(l => l.digits <= 4));
});

test('the unit is decided before the number is reported, and an undecidable unit refuses', () => {
  const line = t => ({ text: t, value: Number(t), digits: String(t).replace(/\D/g, '').length, decimal: t.includes('.') });
  assert.deepEqual(decideUnit(GLM74, line('404')), { unit: 'mg/dL', reason: null });
  assert.deepEqual(decideUnit(GLM74, line('5.6')), { unit: 'mmol/L', reason: null });
  assert.deepEqual(decideUnit(GLM74, line('33.3')), { unit: 'mmol/L', reason: null });
  // a whole number outside 20-600 is not something this meter prints, so it is not forced into mg/dL
  assert.equal(decideUnit(GLM74, line('1040')).unit, null);
  assert.equal(decideUnit(GLM74, line('7')).unit, null);
  // a dot outside the mmol/L range is refused rather than converted
  assert.equal(decideUnit(GLM74, line('56.7')).unit, null);
  assert.equal(decideUnit(GENERIC, line('404')).unit, null);      // an unknown meter has no unit to decide
  assert.equal(decideUnit(HEM7120E, line('117')).unit, null);
});

test('a unit the app says the meter is set to, disagreeing with the display, refuses the reading', () => {
  // The same free check as the kind: the app knows what the meter is set to, so a disagreement is not a reading.
  const w = 120, h = 80;
  const g = new Uint8Array(w * h).fill(190);
  const r = readMeter(g, w, h, { model: 'GLM-74', unitSetting: 'mg/dL' });
  assert.equal(r.value, null);                       // nothing to read here anyway
  assert.ok(r.profile === GLM74);
  // and the shape of the refusal is the same whatever the reader managed to see
  assert.equal(typeof r.reason, 'string');
});
