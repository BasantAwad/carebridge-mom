// Train the digit classifier that `web/src/vision/digitnet.js` runs, and write its weights as JSON.
//
//   python tools/vision/make_synthetic.py --digit-cells /tmp/cells --count 6000 --seed 5
//   node tools/vision/train_digit_mlp.mjs /tmp/cells --out web/src/vision/digit_weights.js
//
// No dependency: plain arithmetic over typed arrays, the same code path the reader uses for its features
// (`cellFeature`), so a patch is built one way in training and at inference. The training set is synthetic glyphs
// from `make_synthetic.py --digit-cells`; the family's eight photographs are a holdout and this file never sees them.
//
// The features come from the *jittered* cell box, because the reader never knows the box exactly: the pitch it finds
// is right to a few percent and the cell's top edge sits a little above or below the glyph. Training on a box that is
// always perfect would teach a classifier that only works on a grid this project has already failed to build.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PATCH_W, PATCH_H, N_FEATURES, CLASSES, UNSURE, inkResponse, cellFeature, classify } from '../../web/src/vision/digitnet.js';

function readPgm(path) {
  const buf = readFileSync(path);
  let pos = 0; const fields = [];
  while (fields.length < 4) {
    while (pos < buf.length && [0x20, 0x0a, 0x0d, 0x09].includes(buf[pos])) pos++;
    if (buf[pos] === 0x23) { while (pos < buf.length && buf[pos] !== 0x0a) pos++; continue; }
    const start = pos;
    while (pos < buf.length && ![0x20, 0x0a, 0x0d, 0x09].includes(buf[pos])) pos++;
    fields.push(buf.subarray(start, pos).toString('ascii'));
  }
  pos++;
  const w = Number(fields[1]), h = Number(fields[2]);
  return { gray: new Uint8Array(buf.subarray(pos, pos + w * h)), w, h };
}

// ---- arguments ------------------------------------------------------------------------------------------------
const args = process.argv.slice(2);
const dir = args[0];
if (!dir) { console.error('usage: node tools/vision/train_digit_mlp.mjs DIR [--out FILE] [--hidden N] [--epochs N] [--seed N] [--jitter N]'); process.exit(2); }
const opt = (name, dflt) => { const i = args.indexOf(name); return i > 0 ? args[i + 1] : dflt; };
const outPath = opt('--out', 'web/src/vision/digit_weights.js');
const HIDDEN = Number(opt('--hidden', 24));
const EPOCHS = Number(opt('--epochs', 14));
const SEED = Number(opt('--seed', 1234));
const JITTER = Number(opt('--jitter', 3));
const VAL_FRACTION = 0.12;

const labels = JSON.parse(readFileSync(join(dir, 'labels.json'), 'utf8'));
const names = Object.keys(labels).filter(n => !n.startsWith('_')).sort();
if (!names.length) { console.error('no labelled cells in ' + dir); process.exit(2); }

// ---- deterministic RNG (so the shipped weights can be rebuilt bit for bit) --------------------------------------
let seed = SEED >>> 0;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const randn = () => { let u = 0, v = 0; while (u === 0) u = rand(); while (v === 0) v = rand(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

// ---- samples --------------------------------------------------------------------------------------------------
// A sample is one jittered crop of one rendered cell. Jitter is applied to the box, not to the pixels: that is what the
// reader gets wrong.
const N = N_FEATURES;
const X = [], Y = [], GROUP = [];
let gid = 0;
for (const name of names) {
  const rec = labels[name];
  const { gray, w, h } = readPgm(join(dir, name + '.pgm'));
  const [bx0, by0, bx1, by1] = rec.cell;
  const cw = bx1 - bx0, chh = by1 - by0;
  const R = inkResponse(gray, w, h, chh);   // the cell height, exactly as the reader does it
  const label = String(rec.cls);
  const cls = /^[0-9]$/.test(label) ? CLASSES.indexOf(label) : UNSURE;   // letters, blanks, half cells: "not a digit"
  const copies = cls === UNSURE ? Math.max(1, Math.round(JITTER * 1.6)) : JITTER;
  for (let k = 0; k < copies; k++) {
    const sx = k === 0 ? 1 : 1 + (rand() - 0.5) * 0.24;          // the cell is a little wider or narrower
    const sy = k === 0 ? 1 : 1 + (rand() - 0.5) * 0.24;
    const dx = k === 0 ? 0 : (rand() - 0.5) * 0.30 * cw;
    const dy = k === 0 ? 0 : (rand() - 0.5) * 0.30 * chh;
    const cx = (bx0 + bx1) / 2 + dx, cy = (by0 + by1) / 2 + dy;
    const bw = cw * sx / 2, bh = chh * sy / 2;
    const box = { x0: cx - bw, x1: cx + bw, y0: cy - bh, y1: cy + bh };
    X.push(cellFeature(R, w, h, box));
    Y.push(cls);
    GROUP.push(gid);
  }
  gid++;
}

// Split by rendered cell, never by crop: two crops of the same cell in train and validation would flatter the model.
const valGroups = new Set();
for (let g = 0; g < gid; g++) if (rand() < VAL_FRACTION) valGroups.add(g);
const trainIdx = [], valIdx = [];
for (let i = 0; i < X.length; i++) (valGroups.has(GROUP[i]) ? valIdx : trainIdx).push(i);
console.log(`${names.length} cells -> ${X.length} patches (${trainIdx.length} train, ${valIdx.length} val), hidden ${HIDDEN}`);

// ---- the model ------------------------------------------------------------------------------------------------
const C = CLASSES.length;
const w1 = new Float32Array(HIDDEN * N), b1 = new Float32Array(HIDDEN);
const w2 = new Float32Array(C * HIDDEN), b2 = new Float32Array(C);
for (let i = 0; i < w1.length; i++) w1[i] = randn() * Math.sqrt(2 / N);
for (let i = 0; i < w2.length; i++) w2[i] = randn() * Math.sqrt(1 / HIDDEN);

const params = [w1, b1, w2, b2];
const m = params.map(p => new Float32Array(p.length)), v = params.map(p => new Float32Array(p.length));
const B1 = 0.9, B2 = 0.999, EPS = 1e-8, LR = 0.004, L2 = 1e-4, CLIP = 0.5;

function forward(x, needHid) {
  const hid = new Float32Array(HIDDEN);
  for (let k = 0; k < HIDDEN; k++) {
    let s = b1[k];
    const off = k * N;
    for (let i = 0; i < N; i++) s += w1[off + i] * x[i];
    hid[k] = Math.tanh(s);
  }
  const logits = new Float32Array(C);
  for (let c = 0; c < C; c++) {
    let s = b2[c];
    const off = c * HIDDEN;
    for (let k = 0; k < HIDDEN; k++) s += w2[off + k] * hid[k];
    logits[c] = s;
  }
  let mx = -Infinity;
  for (const z of logits) if (z > mx) mx = z;
  let sum = 0;
  const p = new Float32Array(C);
  for (let c = 0; c < C; c++) { p[c] = Math.exp(logits[c] - mx); sum += p[c]; }
  for (let c = 0; c < C; c++) p[c] /= sum;
  return needHid ? { p, hid } : p;
}

const order = trainIdx.slice();
const gW1 = new Float32Array(w1.length), gB1 = new Float32Array(b1.length);
const gW2 = new Float32Array(w2.length), gB2 = new Float32Array(b2.length);
let step = 0;
const t0 = Date.now();
for (let ep = 0; ep < EPOCHS; ep++) {
  const lrNow = LR * (1 - 0.9 * ep / Math.max(1, EPOCHS - 1));   // decay: the last epochs settle rather than bounce
  for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  let loss = 0, correct = 0;
  for (let s = 0; s < order.length; s += 32) {
    gW1.fill(0); gB1.fill(0); gW2.fill(0); gB2.fill(0);
    const batch = order.slice(s, s + 32);
    for (const i of batch) {
      const x = X[i], y = Y[i];
      const { p, hid } = forward(x, true);
      loss -= Math.log(Math.max(1e-9, p[y]));
      let best = 0;
      for (let c = 1; c < C; c++) if (p[c] > p[best]) best = c;
      if (best === y) correct++;
      const dlog = p.slice();
      dlog[y] -= 1;
      for (let c = 0; c < C; c++) {
        const dc = dlog[c];
        const off = c * HIDDEN;
        gB2[c] += dc;
        for (let k = 0; k < HIDDEN; k++) gW2[off + k] += dc * hid[k];
      }
      const dhid = new Float32Array(HIDDEN);
      for (let c = 0; c < C; c++) {
        const dc = dlog[c], off = c * HIDDEN;
        for (let k = 0; k < HIDDEN; k++) dhid[k] += dc * w2[off + k];
      }
      for (let k = 0; k < HIDDEN; k++) {
        const dh = dhid[k] * (1 - hid[k] * hid[k]);
        gB1[k] += dh;
        const off = k * N;
        for (let i2 = 0; i2 < N; i2++) gW1[off + i2] += dh * x[i2];
      }
    }
    const scale = 1 / batch.length;
    step++;
    const grads = [gW1, gB1, gW2, gB2];
    for (let pi = 0; pi < params.length; pi++) {
      const P = params[pi], G = grads[pi], M = m[pi], V = v[pi];
      const decay = pi === 0 || pi === 2 ? L2 : 0;
      for (let i = 0; i < P.length; i++) {
        let g = G[i] * scale + decay * P[i];
        if (g > CLIP) g = CLIP; else if (g < -CLIP) g = -CLIP;   // per-sample-mean gradient, so the clip is on the step
        M[i] = B1 * M[i] + (1 - B1) * g;
        V[i] = B2 * V[i] + (1 - B2) * g * g;
        const mh = M[i] / (1 - Math.pow(B1, step)), vh = V[i] / (1 - Math.pow(B2, step));
        P[i] -= lrNow * mh / (Math.sqrt(vh) + EPS);
      }
    }
  }
  // validation
  let vCorrect = 0, vDigitWrong = 0;
  for (const i of valIdx) {
    const p = forward(X[i], false);
    let best = 0;
    for (let c = 1; c < C; c++) if (p[c] > p[best]) best = c;
    if (best === Y[i]) vCorrect++;
    if (Y[i] !== UNSURE && best !== Y[i] && best !== UNSURE) vDigitWrong++;
  }
  console.log(`epoch ${String(ep + 1).padStart(2)}  train loss ${(loss / order.length).toFixed(4)}  train acc ${(correct / order.length).toFixed(4)}  val acc ${(vCorrect / valIdx.length).toFixed(4)}  val digit-wrong ${vDigitWrong}`);
}
console.log(`trained in ${((Date.now() - t0) / 1000).toFixed(1)} s`);

// ---- what a floor would do to the validation set ----------------------------------------------------------------
// The reader accepts a digit only if its probability clears a floor. The shipped floor is 0.85 and this table is how it
// was checked, not how it was chosen: a floor is never lowered to make a photograph pass.
const weights = { in: N, hidden: HIDDEN, patch_w: PATCH_W, patch_h: PATCH_H, classes: CLASSES, w1: Array.from(w1), b1: Array.from(b1), w2: Array.from(w2), b2: Array.from(b2) };
console.log('\nfloor  accepted  coverage  precision  wrong  unsure-caught');
for (const floor of [0.5, 0.6, 0.7, 0.8, 0.85, 0.9, 0.95, 0.98, 0.995]) {
  let acc = 0, digits = 0, wrong = 0, unsureCaught = 0, unsureN = 0;
  for (const i of valIdx) {
    const r = classify(X[i], weights);
    if (Y[i] === UNSURE) { unsureN++; if (r.label === 'unsure' || r.prob < floor) unsureCaught++; continue; }
    digits++;
    if (r.label !== 'unsure' && r.prob >= floor) { acc++; if (r.label !== CLASSES[Y[i]]) wrong++; }
  }
  const prec = acc ? 1 - wrong / acc : 1;
  console.log(`${floor.toFixed(3)}  ${String(acc).padStart(6)}/${digits}  ${(acc / digits).toFixed(3)}  ${prec.toFixed(4)}  ${String(wrong).padStart(5)}  ${(unsureCaught / unsureN).toFixed(3)}`);
}

// confusion on the validation set at the shipped floor, so a rebuild that goes bad is visible
const FLOOR = 0.85;
const conf = {};
for (const i of valIdx) {
  const r = classify(X[i], weights);
  const truth = CLASSES[Y[i]];
  const said = (r.label === 'unsure' || r.prob < FLOOR) ? 'unsure' : r.label;
  conf[truth] = conf[truth] || {};
  conf[truth][said] = (conf[truth][said] || 0) + 1;
}
console.log('\nconfusion (validation, floor ' + FLOOR + '): truth -> said');
for (const k of Object.keys(conf).sort()) console.log(' ', k.padEnd(7), JSON.stringify(conf[k]));

// ---- write the weights -----------------------------------------------------------------------------------------
const round = (a, d) => Array.from(a, x => Number(x.toFixed(d)));
const json = {
  version: 1,
  generated_by: 'tools/vision/train_digit_mlp.mjs',
  trained_on: 'synthetic digit cells from tools/vision/make_synthetic.py --digit-cells (no real photograph)',
  in: N,
  patch: [PATCH_W, PATCH_H],
  hidden: HIDDEN,
  classes: CLASSES,
  floor: FLOOR,
  w1: round(w1, 4), b1: round(b1, 4), w2: round(w2, 4), b2: round(b2, 4),
};
const body = `// The learned digit classifier's weights. GENERATED FILE - rebuild with:
//   python tools/vision/make_synthetic.py --digit-cells /tmp/cells --count 6000 --seed 5
//   node tools/vision/train_digit_mlp.mjs /tmp/cells --out web/src/vision/digit_weights.js
//
// Trained on simulated glyph cells only (tools/vision/make_synthetic.py --digit-cells). The family's eight real
// photographs are a holdout: they were never in the training set and no weight here was fitted to them.
//
// Shape: ${PATCH_W}x${PATCH_H} patch -> ${HIDDEN} tanh -> ${C} softmax (${CLASSES.join(' ')}).
// Plain JSON in an ES module: no fetch, no bundler, no dependency, and nothing for the service worker to cache.
export default ${JSON.stringify(json)};
`;
writeFileSync(outPath, body);
console.log(`\nweights -> ${outPath} (${(body.length / 1024).toFixed(0)} KB)`);
