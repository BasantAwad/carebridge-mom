// The meter reader, tested without a browser: it is pure maths over a grayscale buffer, so the digits can be drawn
// into a buffer and the decoder asked to read them back. This is the code the phone runs, not a copy of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toGray, otsu, threeTone, toneMask, scoreCell, maskIntegral, segmentBand, readAt, readDisplay, findPanel,
  rotateQuarter, CELL_ASPECT,
} from '../src/vision/seven.js';
import { parseReading, MMOLL_TO_MGDL } from '../src/vision/parse.js';

const TEMPLATES = {
  0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg',
  5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg',
};

/** Draw one seven-segment digit into a buffer: dark bars on a pale ground, the way an LCD looks. */
function drawDigit(g, w, x0, y0, cw, ch, digit, { ink = 30, paper = 200, ghost = 185 } = {}) {
  const t = Math.max(2, Math.round(0.14 * ch));
  const bars = {
    a: [x0 + 0.18 * cw, y0, x0 + 0.82 * cw, y0 + 0.12 * ch],
    b: [x0 + 0.82 * cw, y0 + 0.08 * ch, x0 + cw, y0 + 0.46 * ch],
    c: [x0 + 0.82 * cw, y0 + 0.54 * ch, x0 + cw, y0 + 0.92 * ch],
    d: [x0 + 0.18 * cw, y0 + 0.88 * ch, x0 + 0.82 * cw, y0 + ch],
    e: [x0, y0 + 0.54 * ch, x0 + 0.18 * cw, y0 + 0.92 * ch],
    f: [x0, y0 + 0.08 * ch, x0 + 0.18 * cw, y0 + 0.46 * ch],
    g: [x0 + 0.18 * cw, y0 + 0.44 * ch, x0 + 0.82 * cw, y0 + 0.56 * ch],
  };
  for (const [name, [ax, ay, bx, by]] of Object.entries(bars)) {
    const lit = TEMPLATES[digit].includes(name);
    const v = lit ? ink : ghost;
    if (!lit) continue;                                       // an unlit bar is barely visible on a real LCD
    for (let y = Math.round(ay); y < Math.round(by); y++) {
      for (let x = Math.round(ax); x < Math.round(bx); x++) {
        if (y >= 0 && y < g.h && x >= 0 && x < g.w) g.data[y * g.w + x] = v;
      }
    }
  }
}

function canvas(w, h, paper = 200) {
  const data = new Uint8Array(w * h).fill(paper);
  return { w, h, data };
}

function drawRow(g, x0, y0, cw, ch, digits, pitch = 1.32, opts) {
  digits.split('').forEach((d, i) => drawDigit(g, g.w, Math.round(x0 + i * cw * pitch), y0, cw, ch, d, opts));
}

test('luminance is the standard weighted sum', () => {
  assert.deepEqual([...toGray(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]), 2, 1)], [255, 0]);
});

test('the two-tone split lands between the bars and the glass', () => {
  const g = canvas(100, 20, 200);
  for (let i = 0; i < 300; i++) g.data[i] = 30;              // a fifth of the pixels are bars
  const cut = otsu(g.data, g.w, g.h);
  assert.ok(cut >= 30 && cut < 200, `cut ${cut}`);
});

test('three tones separate the bars from the glass even with a bright patch in the frame', () => {
  const g = canvas(300, 20, 200);
  for (let i = 0; i < 60; i++) g.data[i] = 25;                // bars
  for (let i = 60; i < 120; i++) g.data[i] = 250;             // glare
  const [t1, t2] = threeTone(g.data, g.w, g.h);
  assert.ok(t1 > 25 && t1 < 200, `low cut ${t1}`);
  assert.ok(t2 > 200 && t2 < 250, `high cut ${t2}`);
});

test('a polarity mask keeps one side of the cut and drops the other', () => {
  const g = canvas(10, 1, 200);
  g.data[0] = 20;
  const dark = toneMask(g.data, g.w, g.h, { dark: true, t: 100 });
  const light = toneMask(g.data, g.w, g.h, { dark: false, t: 100 });
  assert.equal(dark[0], 1); assert.equal(light[0], 0);
  assert.equal(dark[1], 0); assert.equal(light[1], 1);
});

test('every digit of the seven-segment alphabet is read back from its own cell', () => {
  const cw = 60, ch = 100;
  for (let d = 0; d <= 9; d++) {
    const g = canvas(cw + 20, ch + 20, 200);
    drawDigit(g, g.w, 10, 10, cw, ch, d);
    const mask = toneMask(g.data, g.w, g.h, { dark: true, t: 120 });
    const s = maskIntegral(mask, g.w, g.h);
    const c = scoreCell(s, g.w + 1, g.h + 1, 10, 10, cw, ch);
    assert.equal(c.digit, String(d), `drew ${d}, read ${c.digit}`);
    assert.ok(c.score > 0.7, `${d} scored ${c.score}`);
  }
});

test('a row of three digits is segmented and read as one number', () => {
  const cw = 56, ch = 96;
  const g = canvas(600, 160, 200);
  drawRow(g, 60, 30, cw, ch, '128');
  const mask = toneMask(g.data, g.w, g.h, { dark: true, t: 120 });
  const lines = readAt(mask, g.w, g.h).lines;
  assert.equal(lines.length, 1, JSON.stringify(lines));
  assert.equal(lines[0].text, '128');
});

test('a light-on-dark display is read too', () => {
  const cw = 56, ch = 96;
  const g = canvas(600, 160, 40);                            // dark glass
  drawRow(g, 60, 30, cw, ch, '97', 1.32, { ink: 235, ghost: 70 });   // lit bars, the way a backlit LCD looks
  const mask = toneMask(g.data, g.w, g.h, { dark: false, t: 120 });
  const lines = readAt(mask, g.w, g.h).lines;
  assert.equal(lines[0]?.text, '97');
});

test('a blank photo has no number in it', () => {
  const g = canvas(300, 200, 190);
  assert.deepEqual(readAt(toneMask(g.data, g.w, g.h, { dark: true, t: 120 }), g.w, g.h).lines, []);
});

test('the display is found inside a larger frame, and not mistaken for a blank wall', () => {
  const g = canvas(600, 400, 240);                            // white table
  for (let y = 80; y < 320; y++) for (let x = 120; x < 480; x++) g.data[y * g.w + x] = 180;   // the glass
  drawRow(g, 180, 120, 56, 96, '74');
  const p = findPanel(g.data, g.w, g.h);
  assert.ok(p, 'no panel found');
  assert.ok(p.x0 >= 100 && p.x1 <= 500 && p.y0 >= 60 && p.y1 <= 340, JSON.stringify(p));
  assert.equal(findPanel(canvas(300, 300, 200).data, 300, 300), null);   // nothing written on it: no display
});

test('a quarter turn is reversible', () => {
  const g = canvas(4, 3, 0);
  for (let i = 0; i < g.data.length; i++) g.data[i] = i;
  const r = rotateQuarter(g.data, g.w, g.h, 1);
  assert.equal(r.w, 3); assert.equal(r.h, 4);
  const back = rotateQuarter(r.gray, r.w, r.h, 3);
  assert.deepEqual([...back.gray], [...g.data]);
});

test('a band is split at the pitch the display uses, so a narrow 1 is not dropped', () => {
  const cw = 56, ch = 96;
  const g = canvas(700, 160, 200);
  drawRow(g, 60, 30, cw, ch, '151');
  const mask = toneMask(g.data, g.w, g.h, { dark: true, t: 120 });
  const band = { y0: 30, y1: 30 + ch - 1, h: ch };
  const cells = segmentBand(mask, g.w, band, { x0: 60 + Math.round(0.7 * cw), x1: 60 + Math.round(2 * cw * 1.32) + cw });
  assert.deepEqual(cells.map(c => c.digit), ['1', '5', '1']);
});

// ---- parsing: which number is which -------------------------------------------------------------

const bp = (sys, dia, pulse) => ([
  { text: String(sys), value: sys, conf: 0.95, digits: 3, h: 100, y0: 10, y1: 110, x0: 0, x1: 90 },
  { text: String(dia), value: dia, conf: 0.95, digits: 2, h: 80, y0: 130, y1: 210, x0: 0, x1: 80 },
  ...(pulse ? [{ text: String(pulse), value: pulse, conf: 0.9, digits: 2, h: 55, y0: 230, y1: 285, x0: 0, x1: 60 }] : []),
]);

test('a monitor shows systolic above diastolic, and the smaller number is the pulse', () => {
  const r = parseReading(bp(128, 82, 71));
  assert.equal(r.value.kind, 'BP');
  assert.equal(r.value.sys, 128); assert.equal(r.value.dia, 82); assert.equal(r.value.pulse, 71);
});

test('a single big number is a glucose value', () => {
  const r = parseReading([{ text: '104', value: 104, conf: 0.95, digits: 3, h: 100, y0: 10, y1: 110, x0: 0, x1: 90 }]);
  assert.equal(r.value.kind, 'G'); assert.equal(r.value.glucose, 104);
});

test('the two numbers are never swapped, and a systolic is never offered as glucose', () => {
  // The form says blood pressure, so only a pressure pair may come back.
  const r = parseReading([{ text: '128', value: 128, conf: 0.95, digits: 3, h: 100, y0: 10, y1: 110, x0: 0, x1: 90 }], { kind: 'BP' });
  assert.equal(r.value, null);
  assert.equal(r.reason, 'no-pressure-pair');
  // And when the form says glucose, a pressure pair is not read as one.
  const g = parseReading(bp(128, 82, 71), { kind: 'G' });
  assert.equal(g.value, null);
});

test('a number outside the physiological bounds is refused, not reported', () => {
  const r = parseReading([{ text: '888', value: 888, conf: 0.95, digits: 3, h: 100, y0: 10, y1: 110, x0: 0, x1: 90 }], { kind: 'G' });
  assert.equal(r.value, null);
  assert.equal(r.reason, 'no-glucose-number');
});

test('diastolic above systolic is not a reading', () => {
  const r = parseReading(bp(82, 128), { kind: 'BP' });
  assert.equal(r.value, null);
});

test('a low-confidence digit is not used', () => {
  const lines = bp(128, 82).map(l => ({ ...l, conf: 0.5 }));
  assert.equal(parseReading(lines, { kind: 'BP' }).value, null);
  assert.equal(parseReading(lines, { kind: 'BP' }).reason, 'no-number');
});

test('a meter set to mmol/L is converted, and the read value is kept beside it', () => {
  const r = parseReading([{ text: '5.6', value: 5.6, conf: 0.95, digits: 2, decimal: true, h: 100, y0: 10, y1: 110, x0: 0, x1: 90 }], { kind: 'G' });
  assert.equal(r.value.glucose, Math.round(5.6 * MMOLL_TO_MGDL));
  assert.deepEqual(r.value.read, { value: 5.6, unit: 'mmol/L' });
});

test('an empty read has a reason the screen can explain', () => {
  const r = parseReading([]);
  assert.equal(r.value, null);
  assert.equal(r.reason, 'no-number');
});
