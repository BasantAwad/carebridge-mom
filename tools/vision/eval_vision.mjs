// Run the SHIPPED decoder (web/src/vision/*.js) over a folder of PGM photos and write predictions in the shape
// tools/eval_ocr.py scores. No dependency: it reads the raw grayscale files tools/vision/prep_images.py wrote.
//
//   node tools/vision/eval_vision.mjs DIR [--out preds.json] [--verbose] [--reader learned|template|hybrid]
//                                        [--saturation] [--guide-box]
//
// `--reader template` runs the seven-segment grid decoder this project shipped before the learned digit classifier, so
// the two can be measured on the same folder and the change is visible rather than claimed.
//
// A photo the decoder cannot read produces an empty prediction, which eval_ocr.py counts as an abstention, not an
// error. A photo it reads and gets wrong is a confident error, and that is the number that must stay at zero.
import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';
import { join, basename } from 'node:path';
import { readDisplay } from '../../web/src/vision/seven.js';
import { parseReading } from '../../web/src/vision/parse.js';
import { readGuide } from '../../web/src/vision/guide.js';
import { modelFor, modelRefusal } from '../../web/src/vision/models.js';

function readPgm(path) {
  const buf = readFileSync(path);
  // P5\n<w> <h>\n255\n<bytes>
  let pos = 0, fields = [];
  while (fields.length < 4) {
    while (pos < buf.length && (buf[pos] === 0x20 || buf[pos] === 0x0a || buf[pos] === 0x0d || buf[pos] === 0x09)) pos++;
    if (buf[pos] === 0x23) { while (pos < buf.length && buf[pos] !== 0x0a) pos++; continue; }   // comment
    let start = pos;
    while (pos < buf.length && ![0x20, 0x0a, 0x0d, 0x09].includes(buf[pos])) pos++;
    fields.push(buf.subarray(start, pos).toString('ascii'));
  }
  pos++;                                   // exactly one whitespace byte before the raster
  const [, w, h] = [fields[0], Number(fields[1]), Number(fields[2])];
  if (fields[0] !== 'P5') throw new Error(`${path}: not a P5 PGM`);
  return { gray: new Uint8Array(buf.subarray(pos, pos + w * h)), w, h };
}

const args = process.argv.slice(2);
const dir = args[0];
if (!dir) { console.error('usage: node tools/vision/eval_vision.mjs DIR [--out preds.json]'); process.exit(2); }
const opt = name => { const i = args.indexOf(name); return i > 0 ? args[i + 1] : null; };
const verbose = args.includes('--verbose');
const kind = opt('--kind');                       // 'BP' or 'G' when the folder is all one kind
const reader = opt('--reader') || 'learned';      // 'template' = the grid decoder this replaced
const useSat = args.includes('--saturation');     // hand the reader the saturation channel as well as luma
const guideBox = args.includes('--guide-box');    // the photos were taken through the guide box: crop before reading
const model = opt('--model');                      // 'GLM-74' / 'HEM-7120-E': what the meter can show at all
const outPath = opt('--out') || join(dir, 'predictions.json');

const preds = {}, report = [];
for (const f of readdirSync(dir).filter(f => f.endsWith('.pgm') && !f.endsWith('.sat.pgm')).sort()) {
  const { gray, w, h } = readPgm(join(dir, f));
  let sat = null;
  if (useSat) { try { sat = readPgm(join(dir, f.replace(/\.pgm$/, '.sat.pgm'))).gray; } catch { sat = null; } }
  const t0 = process.hrtime.bigint();
  let read = { value: null, reason: 'no-number' };
  // A guide-box folder is read through the crop, so the measurement is of the mode that will actually run on a
  // photograph taken through a box - and of nothing outside it.
  const acceptFn = ls => { const r = parseReading(ls, { kind }); return r.value ? 1 : (ls.length ? 0.25 : 0); };
  const { lines } = guideBox
    ? readGuide(gray, w, h, { reader, sat, accept: acceptFn, model })
    : readDisplay(gray, w, h, { reader, sat, accept: acceptFn, model });
  read = parseReading(lines, { kind });
  // A reading the meter cannot physically show is refused here, so it counts as an abstention rather than as a wrong
  // number the reader was never allowed to offer.
  const veto = read.value ? modelRefusal(modelFor(model), read.value) : null;
  if (veto) read = { value: null, reason: `model: ${veto}` };
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  const name = basename(f, '.pgm');
  preds[name] = read.value || {};          // {} = abstained
  report.push({ name, ms: Math.round(ms), lines: lines.map(l => `${l.text}@${l.conf}`).join(' '), read: read.value, why: read.reason });
  if (verbose) console.log(`${name.padEnd(34)} ${String(Math.round(ms)).padStart(4)}ms  lines=[${report.at(-1).lines}]  -> ${JSON.stringify(read.value || {})} ${read.reason || ''}`);
}
writeFileSync(outPath, JSON.stringify(preds, null, 1));
const abstained = report.filter(r => !r.read).length;
console.log(`\n${report.length} photo(s), ${report.length - abstained} read, ${abstained} abstained -> ${outPath}`);
const times = report.map(r => r.ms).sort((a, b) => a - b);
if (times.length) console.log(`time per photo: median ${times[Math.floor(times.length / 2)]} ms, max ${times.at(-1)} ms`);
