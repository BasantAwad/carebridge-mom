// Reading a seven-segment LCD (a glucose meter or a blood-pressure monitor) out of a photo, on the phone.
//
// Why seven segments and not OCR: every meter in this house draws its numbers with the same seven bars. The bars are
// known shapes, so a digit can be checked against them instead of guessed from a trained model, and a bar that is half
// lit comes back as a low score rather than a plausible wrong number. That matters here: a wrong glucose value is
// worse than no value (SAFETY.md 5), so the decoder is built to say "I could not read this" loudly.
//
// This file is pure maths over a grayscale buffer: no DOM, no canvas, no dependency, so node --test runs the exact
// code the phone runs and the accuracy harness (tools/vision/) measures the shipped decoder, not a copy of it.
//
// Pipeline: grayscale -> local contrast mask (a pixel that differs from its neighbourhood, either darker or lighter,
// so a backlit LCD and an ordinary one are both covered) -> connected components -> keep the bar-shaped ones -> group
// bars into digits -> group digits into rows -> read each digit by asking which of its seven bars are lit -> match
// against the ten templates. Digits are found from the bars rather than from merged blobs because a blob merge breaks
// the moment the light is wrong: one radius too large welds a digit to the bezel, one too small splits it in three.

import { inkResponse, inkResponseRadii, cellFeature, classify, percentile, MIN_SPREAD } from './digitnet.js';
import WEIGHTS from './digit_weights.js';
import { modelFor } from './models.js';

/** Which bars are lit for each digit: a top, b top-right, c bottom-right, d bottom, e bottom-left, f top-left, g middle. */
export const TEMPLATES = {
  0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg',
  5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg',
};

/** Bar sampling boxes as fractions of a digit cell: [x0, y0, x1, y1]. */
export const ZONES = {
  a: [0.18, 0.00, 0.82, 0.15],
  b: [0.76, 0.08, 1.00, 0.45],
  c: [0.76, 0.55, 1.00, 0.92],
  d: [0.18, 0.85, 0.82, 1.00],
  e: [0.00, 0.55, 0.24, 0.92],
  f: [0.00, 0.08, 0.24, 0.45],
  g: [0.18, 0.42, 0.82, 0.58],
};

export const DIGIT_MIN_CONF = 0.80;   // a digit under this is not a digit: the whole number is dropped
export const LINE_MIN_CONF = 0.85;    // SAFETY.md 5: under 0.85 a reading is rejected and typed by hand
export const CELL_ASPECT = 0.58;      // a seven-segment digit is a bit over half as wide as it is tall

/** RGBA (canvas ImageData) -> one byte of luminance per pixel. */
export function toGray(rgba, w, h) {
  const out = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = (rgba[p] * 299 + rgba[p + 1] * 587 + rgba[p + 2] * 114) / 1000;
  }
  return out;
}

/** Summed-area table, so any box mean is four reads. (w+1) x (h+1) so the edges need no special case. */
export function integral(gray, w, h) {
  const s = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + row;
    }
  }
  return s;
}

/**
 * The display itself: the largest smooth, uniformly-lit rectangle in the photo.
 *
 * Everything else in the frame - the plastic body, a table, a hand, the printed labels - is either not uniform or not
 * uniform at the same brightness. Finding the panel first is what makes the rest of the pipeline safe: the threshold
 * that separates bars from glass can then be taken from the glass itself, and a photo of a dark meter on a white
 * table cannot be split into "meter" and "table" and have its digits lost in the process.
 *
 * Returns {x0,y0,x1,y1,level} in pixels, or null.
 */
export function findPanel(gray, w, h) {
  const bs = Math.max(6, Math.round(Math.min(w, h) / 48));
  const gw = Math.floor(w / bs), gh = Math.floor(h / bs);
  if (gw < 4 || gh < 4) return null;
  const level = new Float64Array(gw * gh), spread = new Float64Array(gw * gh);
  for (let by = 0; by < gh; by++) {
    for (let bx = 0; bx < gw; bx++) {
      const vals = [];
      for (let y = by * bs; y < (by + 1) * bs; y += 2) for (let x = bx * bs; x < (bx + 1) * bs; x += 2) vals.push(gray[y * w + x]);
      vals.sort((a, b) => a - b);
      const k = vals.length >> 1;
      level[by * gw + bx] = vals[k];
      spread[by * gw + bx] = vals[vals.length - 1] - vals[0];
    }
  }
  const flat = i => spread[i] <= 26;                       // a block with no hard edge inside it
  const seen = new Uint8Array(gw * gh), stack = new Int32Array(gw * gh), comps = [];
  for (let start = 0; start < gw * gh; start++) {
    if (!flat(start) || seen[start]) continue;
    let sp = 0, n = 0, x0 = gw, y0 = gh, x1 = -1, y1 = -1, sum = 0;
    const push = i => { seen[i] = 1; stack[sp++] = i; };
    push(start);
    while (sp) {
      const i = stack[--sp], x = i % gw, y = (i - x) / gw;
      n++; sum += level[i];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const near = (j) => flat(j) && !seen[j] && Math.abs(level[j] - level[i]) <= 14;
      if (x > 0 && near(i - 1)) push(i - 1);
      if (x < gw - 1 && near(i + 1)) push(i + 1);
      if (y > 0 && near(i - gw)) push(i - gw);
      if (y < gh - 1 && near(i + gw)) push(i + gw);
    }
    comps.push({ n, x0, y0, x1, y1, mean: sum / n });
  }
  let best = null, bestScore = 0;
  for (const c of comps) {
    const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
    const fill = c.n / (bw * bh);
    const aspect = (bw * bs) / (bh * bs);
    if (fill < 0.45 || aspect < 0.35 || aspect > 6) continue;
    const px0 = c.x0 * bs, py0 = c.y0 * bs, px1 = Math.min(w - 1, (c.x1 + 1) * bs - 1), py1 = Math.min(h - 1, (c.y1 + 1) * bs - 1);
    const area = (px1 - px0 + 1) * (py1 - py0 + 1);
    if (area < 0.02 * w * h) continue;
    const hist = new Float64Array(256);
    for (let y = py0; y <= py1; y += 2) for (let x = px0; x <= px1; x += 2) hist[gray[y * w + x]]++;
    const pct = p => { let acc = 0; const total = hist.reduce((a, b) => a + b, 0); for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= p * total) return v; } return 255; };
    const contrast = pct(0.98) - pct(0.02);
    if (contrast < 40) continue;                           // nothing written on it: not a display
    const score = fill * Math.sqrt(area) * Math.min(contrast, 180);
    if (score > bestScore) { bestScore = score; best = { x0: px0, y0: py0, x1: px1, y1: py1, level: Math.round(c.mean) }; }
  }
  return best;
}

/** Three-tone split of a photo: the bars, the glass, and whatever else is in the frame (glare, the table).
 *  Two tones are not enough - a bright patch or a white body takes one of them and the bars end up on the wrong side.
 *  Returns the two cut points. */
export function threeTone(gray, w, h) {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  const pct = p => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= p * total) return v; } return 255; };
  let c = [pct(0.10), pct(0.50), pct(0.92)];
  for (let iter = 0; iter < 12; iter++) {
    const sum = [0, 0, 0], n = [0, 0, 0];
    for (let v = 0; v < 256; v++) {
      if (!hist[v]) continue;
      let k = 0, d = Infinity;
      for (let i = 0; i < 3; i++) { const dd = Math.abs(v - c[i]); if (dd < d) { d = dd; k = i; } }
      sum[k] += v * hist[v]; n[k] += hist[v];
    }
    c = c.map((v, i) => (n[i] ? sum[i] / n[i] : v));
  }
  c.sort((a, b) => a - b);
  return [Math.round((c[0] + c[1]) / 2), Math.round((c[1] + c[2]) / 2)];
}

/** Median of a histogram-weighted set, for the panel's own tone. */
function histMedian(gray, w, box) {
  const hist = new Float64Array(256);
  let n = 0;
  for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) { hist[gray[y * w + x]]++; n++; }
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc * 2 >= n) return v; }
  return 128;
}

/** Crop a grayscale buffer to a box. */
export function crop(gray, w, box) {
  const cw = box.x1 - box.x0 + 1, ch = box.y1 - box.y0 + 1;
  const out = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) out[y * cw + x] = gray[(box.y0 + y) * w + box.x0 + x];
  return { gray: out, w: cw, h: ch };
}

/** Otsu: the brightness that best splits the photo in two. A meter display is two tones, the LCD and its bars. */
export function otsu(gray, w, h) {
  const hist = new Float64Array(256);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  let sumB = 0, wB = 0, best = 0, bestVar = -1;
  for (let v = 0; v < 256; v++) {
    wB += hist[v];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += v * hist[v];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) { bestVar = between; best = v; }
  }
  return best;
}

/**
 * Ink mask for one polarity: the pixels on the darker side of the Otsu split (`dark` true) or the lighter side.
 * A plain global split, because a photo of a display IS two tones; the local-contrast filters that work on a page of
 * text turn a pale LCD panel into a single white sheet here, which is how a whole display gets read as one digit.
 */
export function toneMask(gray, w, h, { dark = true, t } = {}) {
  const threshold = t === undefined ? otsu(gray, w, h) : t;
  const mask = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) mask[i] = (dark ? gray[i] < threshold : gray[i] >= threshold) ? 1 : 0;
  return mask;
}

/** Connected components (4-connected) as bounding boxes. Iterative: a 1280 px photo can hold many thousands. */
export function blobs(mask, w, h, { minArea = 8 } = {}) {
  const seen = new Uint8Array(w * h), out = [], stack = new Int32Array(w * h);
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let sp = 0, area = 0, x0 = w, y0 = h, x1 = -1, y1 = -1;
    stack[sp++] = start; seen[start] = 1;
    while (sp) {
      const p = stack[--sp], x = p % w, y = (p - x) / w;
      area++;
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
      if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
      if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
      if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
    }
    if (area >= minArea) {
      out.push({ x0, y0, x1, y1, area, w: x1 - x0 + 1, h: y1 - y0 + 1, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 });
    }
  }
  return out;
}

/** Components big enough and solid enough to be a piece of a digit. */
export function inkBlobs(list, w, h) {
  return list.filter(b => {
    const long = Math.max(b.w, b.h);
    if (long < 0.010 * h || long > 0.45 * h) return false;
    return b.area / (b.w * b.h) >= 0.15 && b.area >= 8;
  });
}

/**
 * The rows of a display, found from the mask's own horizontal profile: a row of digits is a band of rows that carry
 * ink, with empty rows between it and the next band. Each band carries its own digit height, which is what makes the
 * reader work whether the display is 200 px wide in the photo or 900.
 */
export function bands(mask, w, h) {
  const counts = new Float64Array(h);
  for (let y = 0; y < h; y++) {
    let n = 0;
    for (let x = 0; x < w; x++) n += mask[y * w + x];
    counts[y] = n;
  }
  const peak = Math.max(...counts);
  if (peak <= 0) return [];
  const floor = Math.max(1, 0.035 * peak);
  const out = [];
  let start = -1;
  for (let y = 0; y <= h; y++) {
    const on = y < h && counts[y] > floor;
    if (on && start < 0) start = y;
    if (!on && start >= 0) {
      if (y - start >= 0.02 * h) out.push({ y0: start, y1: y - 1, h: y - start });
      start = -1;
    }
  }
  return out;
}

/** Integral image of a mask, so the ink share of any box is four reads. */
export function maskIntegral(mask, w, h) {
  const s = new Int32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += mask[y * w + x];
      s[(y + 1) * (w + 1) + x + 1] = s[y * (w + 1) + x + 1] + row;
    }
  }
  return s;
}

/** How much of a box is ink, 0..1, from the integral. */
function share(s, W, H, x0, y0, x1, y1) {
  const a = Math.max(0, Math.round(y0)), b = Math.min(H - 2, Math.round(y1));
  const c = Math.max(0, Math.round(x0)), d = Math.min(W - 2, Math.round(x1));
  if (b < a || d < c) return 0;
  const n = (b - a + 1) * (d - c + 1);
  const sum = s[(b + 1) * W + d + 1] - s[a * W + d + 1] - s[(b + 1) * W + c] + s[a * W + c];
  return n ? sum / n : 0;
}

/** The best digit for a cell of exactly this size, by how much of each of the seven bars is ink. */
export function scoreCell(s, W, H, x0, y0, cw, ch) {
  const d = {};
  for (const [name, z] of Object.entries(ZONES)) {
    d[name] = share(s, W, H, x0 + z[0] * cw, y0 + z[1] * ch, x0 + z[2] * cw - 1, y0 + z[3] * ch - 1);
  }
  const scores = Object.entries(TEMPLATES).map(([digit, on]) => {
    let v = 0;
    for (const name of 'abcdefg') v += on.includes(name) ? d[name] : 1 - d[name];
    return { digit, score: v / 7 };
  }).sort((a, b) => b.score - a.score);
  const fill = share(s, W, H, x0, y0, x0 + cw - 1, y0 + ch - 1);
  // The middle of a seven-segment digit is empty: the bars run round the outside and one bar crosses the waist, so
  // the two white spaces either side of the waist are never ink. A box that straddles two digits has ink there, and
  // without this test every straddle reads as an 8 - which is the one wrong answer that looks completely certain.
  const waist = share(s, W, H, x0 + 0.34 * cw, y0 + 0.16 * ch, x0 + 0.66 * cw, y0 + 0.84 * ch);
  const solid = fill > 0.88 || waist > 0.45;
  const best = solid ? { digit: scores[0].digit, score: 0 } : scores[0];
  return { ...best, margin: scores[0].score - scores[1].score, fill, cell: { x0, y0, x1: x0 + cw - 1, y1: y0 + ch - 1, w: cw, h: ch }, bars: d };
}

/**
 * The same question as scoreCell - what digit is in this cell - answered by the classifier instead of by the bars.
 *
 * This is the swap the learned stage was meant to be: the cell grid, the panel, the rotation and the shear all stay
 * exactly as they are, because those are the parts that already work on a simulated capture; only the last step, "which
 * digit is written here", changes. `score` is the classifier's probability, so it means the same thing to readBand as
 * the template score did: under DIGIT_MIN_CONF the digit is not a digit.
 */
export function scoreCellLearned(R, w, h, x0, y0, cw, ch, weights) {
  const box = { x0, y0, x1: x0 + cw - 1, y1: y0 + ch - 1 };
  const r = classify(cellFeature(R, w, h, box), weights);
  return {
    digit: r.label === 'unsure' ? null : r.label,
    score: r.label === 'unsure' ? 0 : r.prob,
    margin: r.margin,
    cell: { x0, y0, x1: box.x1, y1: box.y1, w: cw, h: ch },
  };
}

/**
 * The same answer asked three times, at three slightly different boxes.
 *
 * The reader never knows the cell exactly: the pitch it found is right to a few percent and the row's top edge sits a
 * little off the glyph. So the one thing a digit must not do is depend on that. A glyph that reads as a 5 in one box
 * and a 6 in the box a pixel to the left is not a digit this reader should offer, however sure either answer was.
 *
 * This is applied only to the cells of a layout that has already passed everything else, so it costs three
 * classifications per digit of a number that is about to be returned, not three per candidate.
 */
export function scoreCellAgreed(R, w, h, x0, y0, cw, ch, weights) {
  const jitter = [[0, 0], [-0.06, 0.05], [0.06, -0.05]];
  let digit = null, worst = 1;
  for (const [fx, fy] of jitter) {
    const box = { x0: x0 + fx * cw, y0: y0 + fy * ch, x1: x0 + cw - 1 + fx * cw, y1: y0 + ch - 1 + fy * ch };
    const r = classify(cellFeature(R, w, h, box), weights);
    if (r.label === 'unsure') return null;
    if (digit === null) digit = r.label;
    else if (digit !== r.label) return null;
    worst = Math.min(worst, r.prob);
  }
  return { digit, prob: worst };
}

/** Which bars of a cell are lit, as densities. */
export function barDensities(mask, w, cell) {
  const s = maskIntegral(mask, w, cell.y1 + 2);
  const out = {};
  for (const [name, z] of Object.entries(ZONES)) {
    out[name] = share(s, w + 1, cell.y1 + 3, cell.x0 + z[0] * cell.w, cell.y0 + z[1] * cell.h, cell.x0 + z[2] * cell.w - 1, cell.y0 + z[3] * cell.h - 1);
  }
  return out;
}

/**
 * Split one band of ink into digits.
 *
 * Not by cutting at the gaps between blobs: a blurred photo welds two digits into one blob and a glare splits one
 * digit into three, and either way the number comes out wrong. Every seven-segment display draws its digits at one
 * pitch, so the reader tries every plausible pitch and offset, scores the digits it would get, and keeps the
 * arrangement that reads best. That also places a "1" correctly, which is a single stroke in the right third of a
 * cell: a method that starts cells where the ink starts would leave it out of the number entirely.
 */
export function segmentBand(mask, w, band, span, opts = {}) {
  const ch = band.h;
  const cw = Math.max(6, Math.round(CELL_ASPECT * ch));
  const s = maskIntegral(mask, w, band.y1 + 2);
  const W = w + 1, H = band.y1 + 3;
  const learned = !!(opts.weights && opts.R);
  let best = null, bestScore = -Infinity;
  // The digits start at the first tall column of ink - but a "1" is one stroke at the right edge of its cell, so the
  // cell that holds it starts up to a cell before the ink does. Both the pitch and that lead-in are searched.
  for (let f = 1.02; f <= 1.60; f += 0.02) {
    const pitch = cw * f;
    for (let lead = 0; lead <= Math.round(0.8 * cw); lead += 2) {
      const start = span.x0 - lead;
      if (start < 0) continue;
      const n = Math.max(1, Math.ceil((span.x1 - start + 1) / pitch));
      if (n > Math.min(8, opts.maxDigits || 8) || start + (n - 1) * pitch + cw > w) continue;
      const cells = [];
      for (let k = 0; k < n; k++) {
        const cx0 = Math.round(start + k * pitch);
        const cell = learned
          ? scoreCellLearned(opts.R, w, band.y1 + 1, cx0, band.y0, cw, ch, opts.weights)
          : scoreCell(s, W, H, cx0, band.y0, cw, ch);
        cell.fill = share(s, W, H, cx0, band.y0, cx0 + cw - 1, band.y0 + ch - 1);
        cells.push(cell);
      }
      // A cell that holds half of each of two digits makes the number *shorter*, which is the wrong answer that gets
      // believed. A pitch that does that cannot leave an empty column at the boundary between two cells, so ask for
      // one: a gap of near-empty ink between every pair of neighbouring cells. This is the test the pitch search was
      // missing - covering the ink is not enough, because one and a half glyphs per cell covers it too.
      if (learned && !gapsClean(s, W, H, cells, band)) continue;
      // The layout is about to be scored; before it counts, every cell in it has to give the same answer in two more
      // boxes a few percent away. A digit that only exists at one exact offset is a coincidence, not a reading.
      if (learned && opts.verify) {
        let agreed = true;
        for (const c of cells) {
          const v = scoreCellAgreed(opts.R, w, band.y1 + 1, c.cell.x0, c.cell.y0, cw, ch, opts.weights);
          if (!v || v.digit !== c.digit || v.prob < (opts.floor ?? DIGIT_MIN_CONF)) { agreed = false; break; }
          c.score = Math.min(c.score, v.prob);
        }
        if (!agreed) continue;
      }
      // Each cell scores by how far it clears the confidence floor, so a layout is not made better by adding a
      // doubtful digit at the end of the number.
      const total = cells.reduce((a, c) => a + (c.score - DIGIT_MIN_CONF), 0);
      if (total > bestScore) { bestScore = total; best = cells; }
    }
  }
  return best || [];
}

/**
 * Is there a gap of near-empty ink between every pair of neighbouring cells?
 *
 * Every seven-segment display draws its digits at one pitch and leaves glass between them. A layout whose boundary
 * between two cells runs through a glyph has no such gap, and that layout is the one that reads a three-digit number as
 * a two-digit one.
 */
function gapsClean(s, W, H, cells, band) {
  for (let k = 0; k + 1 < cells.length; k++) {
    const x0 = cells[k].cell.x1 + 1, x1 = cells[k + 1].cell.x0 - 1;
    if (x1 < x0) return false;                                  // cells touching: no glass between the digits at all
    const strip = share(s, W, H, x0, band.y0, x1, band.y1);
    const fill = Math.min(cells[k].fill ?? 1, cells[k + 1].fill ?? 1);
    if (strip > Math.max(0.12, 0.45 * fill)) return false;
  }
  return true;
}

/** A band -> the number written in it, or null when any digit of it is doubtful. */
export function readBand(mask, w, band, parts, opts = {}) {
  const cells = segmentBand(mask, w, band, parts, opts);
  if (!cells.length) return null;
  let text = '', conf = 1, digits = 0;
  for (const c of cells) {
    if (c.score < DIGIT_MIN_CONF) return null;             // one doubtful digit drops the whole number
    text += c.digit;
    conf = Math.min(conf, c.score);
    digits++;
  }
  if (!digits) return null;
  // A decimal dot: a small mark on the baseline that sits in the space between two digits, overlapping neither.
  // Glucose meters set to mmol/L show one, and reading "5.6" as "56" would be a dangerous number to hand back.
  const dots = (parts.dots || []).filter(d => {
    if (d.h > 0.22 * band.h || d.w > 0.22 * band.h) return false;
    if (d.cy < band.y0 + 0.55 * band.h) return false;                  // on the baseline, not mid-height
    return cells.every(c => d.x1 < c.cell.x0 - 1 || d.x0 > c.cell.x1 + 1);
  });
  if (dots.length > 1) return null;
  if (dots.length === 1) {
    const after = cells.filter(c => c.cell.x1 < dots[0].x0).length;
    if (after > 0 && after < digits) text = text.slice(0, after) + '.' + text.slice(after);
  }
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  if (text.startsWith('.') || text.endsWith('.')) return null;
  return { text, value, conf: round(conf), x0: parts.x0, x1: parts.x1, y0: band.y0, y1: band.y1, h: band.h, digits, decimal: text.includes('.') };
}

const round = n => Math.round(n * 1000) / 1000;

/**
 * The span of the band that holds the digits.
 *
 * A label printed beside the display ("SYS", "PULSE", "mg/dL") sits in the same band as the digits but is shorter, so
 * a column that belongs to a digit carries ink over most of the band's height and a column that belongs to a label
 * does not. Taking the first and last tall column keeps a narrow "1" in the number, which splitting on the gaps
 * between characters would drop.
 */
function digitSpan(mask, w, band, cw = 0) {
  let x0 = -1, x1 = -1, top = band.y1, bottom = band.y0, n = 0;
  for (let x = 0; x < w; x++) {
    let t = -1, b = -1;
    for (let y = band.y0; y <= band.y1; y++) if (mask[y * w + x]) { if (t < 0) t = y; b = y; }
    if (t < 0) continue;
    if (b - t + 1 >= 0.7 * band.h) {
      if (x0 < 0) x0 = x;
      x1 = x;
      if (t < top) top = t;
      if (b > bottom) bottom = b;
      n++;
    }
  }
  if (x0 < 0 || !n) return null;
  // The band is taller than the digits whenever a label with a descender sits in it, and a cell that is too tall
  // smears every bar across the wrong place. The digits' own extent is what the cell height must be.
  return { x0, x1, y0: top, y1: bottom, h: bottom - top + 1 };
}

/** Every number one mask contains. With `weights` and `gray` given, each cell is judged by the classifier. */
export function readAt(mask, w, h, opts = {}) {
  const ink = inkBlobs(blobs(mask, w, h), w, h);
  const lines = [];
  const queue = [...bands(mask, w, h)];
  const all = [];
  // A monitor's rows sit close together and a bright patch can weld two of them into one band. A band that is much
  // taller than the digits it is made of is two rows, and is cut at its thinnest line before anything is read.
  while (queue.length) {
    const band = queue.shift();
    const parts = digitSpan(mask, w, band, 0);
    if (!parts) continue;
    const extents = [];
    for (let x = parts.x0; x <= parts.x1; x++) {
      let t = -1, b = -1;
      for (let y = band.y0; y <= band.y1; y++) if (mask[y * w + x]) { if (t < 0) t = y; b = y; }
      if (t >= 0) extents.push(b - t + 1);
    }
    extents.sort((a, b) => a - b);
    const typical = extents[Math.floor(extents.length / 2)] || 0;
    if (parts.h > 1.45 * typical && band.y1 - band.y0 > 0.06 * h) {
      let cut = -1, least = Infinity;
      for (let y = Math.round(band.y0 + 0.35 * band.h); y <= Math.round(band.y0 + 0.65 * band.h); y++) {
        let n = 0;
        for (let x = parts.x0; x <= parts.x1; x++) n += mask[y * w + x];
        if (n < least) { least = n; cut = y; }
      }
      if (cut > band.y0 + 2 && cut < band.y1 - 2) {
        queue.push({ y0: band.y0, y1: cut - 1, h: cut - band.y0 });
        queue.push({ y0: cut + 1, y1: band.y1, h: band.y1 - cut });
        continue;
      }
    }
    all.push(band);
  }
  for (const band of all) {
    const g0 = digitSpan(mask, w, band, 0);
    if (!g0) continue;
    const cw = Math.max(6, Math.round(CELL_ASPECT * g0.h));
    const g = digitSpan(mask, w, { y0: g0.y0, y1: g0.y1, h: g0.h }, cw);
    if (!g) continue;
    if (!g || g.x1 - g.x0 + 1 < 1.4 * cw) continue;
    const dots = ink.filter(b => b.cy >= band.y0 && b.cy <= band.y1 && b.h < 0.32 * band.h
      && b.x0 >= g.x0 && b.x1 <= g.x1 && b.w < 0.32 * band.h);
    const digitBand = { y0: g.y0, y1: g.y1, h: g.h };
    const R = opts.weights && opts.gray ? inkResponse(opts.gray, w, h, digitBand.h) : null;
    const line = readBand(mask, w, digitBand, { x0: g.x0, x1: g.x1, dots },
      { weights: opts.weights, R, floor: opts.floor, maxDigits: opts.maxDigits });
    if (line) lines.push(line);
  }
  // A meter's reading is the largest thing on its display. The date and time printed above it, and a label beside it,
  // are smaller rows that a classifier reads as digits just as happily - on a real photograph that is how a printed
  // "12:47" became a glucose value. A row less than half the height of the tallest row of digits on the display is
  // text, not the reading, and is dropped before the parser ever sees it.
  if (opts.weights && lines.length > 1) {
    const tallest = Math.max(...lines.map(l => l.h));
    return { lines: lines.filter(l => l.h >= 0.45 * tallest) };
  }
  return { lines };
}

/** Rotate a grayscale buffer a quarter turn clockwise (times = 1) or anticlockwise (times = 3). */
export function rotateQuarter(gray, w, h, times = 1) {
  let g = gray, W = w, H = h;
  for (let t = 0; t < (times % 4 + 4) % 4; t++) {
    const out = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) out[x * H + (H - 1 - y)] = g[y * W + x];
    g = out; const nw = H, nh = W; W = nw; H = nh;
  }
  return { gray: g, w: W, h: H };
}

/**
 * Read a grayscale photo. The one thing a photo cannot tell us is which way up the meter was held, so the upright
 * pass is tried first and a quarter turn each way only if that finds nothing worth having.
 * Returns {lines, quality, rotated} with the numbers largest-and-highest first.
 */
export function readDisplayTemplate(gray, w, h, { enough = 3.4, accept = lines => (lines.length ? 1 : 0), weights = null, verify = false, model = null } = {}) {
  const profile = modelFor(model);
  // `accept` lets the caller say what a good reading looks like (the parser knows that 888 is not a blood pressure),
  // so a confident but impossible answer from one polarity cannot beat a plausible one from the other.
  const score = lines => accept(lines) * lines.reduce((s, l) => s + l.conf * Math.min(l.digits, 4), 0);
  let best = { lines: [], quality: 0, rotated: 0, dark: true, panel: null };
  for (const [times, deg] of [[0, 0], [1, 90], [3, 270], [2, 180]]) {
    const img = times ? rotateQuarter(gray, w, h, times) : { gray, w, h };
    let panel = findPanel(img.gray, img.w, img.h);
    // Pull the panel in a little: its own frame and the dark wedge of a tilted photo sit on the boundary and would
    // otherwise be read as ink across the whole width of the display.
    if (panel) {
      const mx = Math.round(0.035 * (panel.x1 - panel.x0)), my = Math.round(0.05 * (panel.y1 - panel.y0));
      panel = { ...panel, x0: panel.x0 + mx, y0: panel.y0 + my, x1: panel.x1 - mx, y1: panel.y1 - my };
    }
    const view = panel ? crop(img.gray, img.w, panel) : img;
    const [t1, t2] = threeTone(view.gray, view.w, view.h);
    for (const [dark, t] of [[true, t1], [false, t2]]) {
      const lines = readAt(toneMask(view.gray, view.w, view.h, { dark, t }), view.w, view.h,
        weights ? { weights, gray: view.gray, verify, maxDigits: profile.maxDigits } : {}).lines;
      const quality = score(lines);
      if (quality > best.quality) best = { lines, quality, rotated: deg, dark, panel };
      if (best.quality >= enough) break;
    }
    if (best.quality >= enough) break;
  }
  return { lines: best.lines.sort((a, b) => b.h - a.h || a.y0 - b.y0), quality: round(best.quality), rotated: best.rotated, dark: best.dark, panel: best.panel, reader: weights ? 'hybrid' : 'template' };
}


// ===================================================================================================================
// The reading stage that replaced the grid: find the ink, place cells on it, and let the classifier judge each cell.
//
// The template decoder above needs two things a photograph does not give it: the display as a clean two-tone rectangle,
// and a cell grid whose pitch and vertical span match the meter's own glyphs. On the family's eight photographs that
// failed in every combination that was tried, and the failures were the dangerous kind - a 7 read as a 1 because the
// cell's top edge sat above the digit, at 0.9 confidence (docs/eval/mom-meters/README.md).
//
// This stage keeps the parts that worked - the display is found, the ink is found by local contrast, the pitch is
// searched rather than assumed - and replaces the last step. A cell is no longer scored by asking which bars are lit;
// a small classifier looks at the cell and answers with a digit or with "not a digit". It is trained to be unsure on
// the things that make a grid reader wrong: a cell half a pitch off, a glyph with a bar faded, a blank cell, a letter.
//
// The floor is the shipped one, 0.85, unchanged. It is not a knob: no number is ever reported under it, and the
// measurements in docs/eval/README.md were made with it at 0.85 both before and after this change.
// ===================================================================================================================

/** A digit's probability must clear this. The same 0.85 the template decoder uses for a line: SAFETY.md 5. */
export const LEARNED_FLOOR = 0.85;

/** Cell width as a fraction of the digit pitch. A seven-segment cell is mostly gap; 0.62 of the pitch holds the glyph
 *  and a little glass either side, on this family's meter (glyph 0.34-0.58 of the cell height, pitch 1.0-1.5 of it)
 *  and on the simulated ones (pitch 0.73 of it). */
const CELL_W_OF_PITCH = 0.62;

/** Every smooth panel in the photo, best first: the display is one of them and the rest cost only a scan each. */
export function panels(gray, w, h, max = 3, sat = null) {
  const bs = Math.max(6, Math.round(Math.min(w, h) / 48));
  const gw = Math.floor(w / bs), gh = Math.floor(h / bs);
  if (gw < 4 || gh < 4) return [];
  const level = new Float64Array(gw * gh), spread = new Float64Array(gw * gh);
  for (let by = 0; by < gh; by++) {
    for (let bx = 0; bx < gw; bx++) {
      const vals = [];
      for (let y = by * bs; y < (by + 1) * bs; y += 2) for (let x = bx * bs; x < (bx + 1) * bs; x += 2) vals.push(gray[y * w + x]);
      vals.sort((a, b) => a - b);
      level[by * gw + bx] = vals[vals.length >> 1];
      spread[by * gw + bx] = vals[vals.length - 1] - vals[0];
    }
  }
  const flat = i => spread[i] <= 26;
  const seen = new Uint8Array(gw * gh), stack = new Int32Array(gw * gh), comps = [];
  for (let start = 0; start < gw * gh; start++) {
    if (!flat(start) || seen[start]) continue;
    let sp = 0, n = 0, x0 = gw, y0 = gh, x1 = -1, y1 = -1;
    const push = i => { seen[i] = 1; stack[sp++] = i; };
    push(start);
    while (sp) {
      const i = stack[--sp], x = i % gw, y = (i - x) / gw;
      n++;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      const near = j => flat(j) && !seen[j] && Math.abs(level[j] - level[i]) <= 14;
      if (x > 0 && near(i - 1)) push(i - 1);
      if (x < gw - 1 && near(i + 1)) push(i + 1);
      if (y > 0 && near(i - gw)) push(i - gw);
      if (y < gh - 1 && near(i + gw)) push(i + gw);
    }
    comps.push({ n, x0, y0, x1, y1 });
  }
  // A display is not only flat inside, it has an edge all the way round it - a bezel, a shadow, the step down to the
  // body. That is what a tablecloth does not have, and it is why "the largest smooth rectangle" kept coming back with
  // the cloth: flatness alone cannot tell the glass from the table it is lying on.
  const grad = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      grad[y * w + x] = Math.abs(gray[y * w + x + 1] - gray[y * w + x - 1]) + Math.abs(gray[(y + 1) * w + x] - gray[(y - 1) * w + x]);
    }
  }
  const perimeterEdge = box => {
    let sum = 0, n = 0;
    for (let x = box.x0; x <= box.x1; x += 2) { sum += grad[box.y0 * w + x] + grad[box.y1 * w + x]; n += 2; }
    for (let y = box.y0; y <= box.y1; y += 2) { sum += grad[y * w + box.x0] + grad[y * w + box.x1]; n += 2; }
    const mean = n ? sum / n : 0;
    let inner = 0, m = 0;
    for (let y = box.y0 + 4; y < box.y1 - 4; y += 4) for (let x = box.x0 + 4; x < box.x1 - 4; x += 4) { inner += grad[y * w + x]; m++; }
    const inside = m ? inner / m : 1;
    return mean / (inside + 2);                  // an edge round the whole box, relative to what is inside it
  };
  const out = [];
  for (const c of comps) {
    const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
    const fill = c.n / (bw * bh);
    const aspect = bw / bh;
    if (fill < 0.45 || aspect < 0.35 || aspect > 6) continue;
    if (c.n * bs * bs < 0.015 * w * h) continue;
    const box = {
      x0: Math.max(1, c.x0 * bs), y0: Math.max(1, c.y0 * bs),
      x1: Math.min(w - 2, (c.x1 + 1) * bs - 1), y1: Math.min(h - 2, (c.y1 + 1) * bs - 1),
    };
    if (box.x1 - box.x0 < 8 || box.y1 - box.y0 < 8) continue;
    const edge = perimeterEdge(box);
    let colour = 1;
    if (sat) {
      // A backlit LCD is the most saturated thing in its frame - 0.86 to 1.00 against 0.36 to 0.60 outside it, measured
      // on this family's photographs. A reflective grey-green monitor is the *least* saturated thing instead (0.25
      // against 0.42), so what is rewarded is the difference from the surroundings in either direction, not saturation
      // itself: a score that simply liked saturation would lose the one meter the reader reads best.
      let inside = 0, n = 0;
      for (let y = box.y0 + 4; y < box.y1 - 4; y += 4) for (let x = box.x0 + 4; x < box.x1 - 4; x += 4) { inside += sat[y * w + x]; n++; }
      const inSat = n ? inside / n / 255 : 0;
      let total = 0, m = 0;
      for (let y = 0; y < h; y += 8) for (let x = 0; x < w; x += 8) { total += sat[y * w + x]; m++; }
      const outSat = m ? total / m / 255 : inSat;
      colour = 0.6 + Math.min(2.2, Math.abs(inSat - outSat) / 0.22);
    }
    out.push({ ...box, edge, colour, score: fill * Math.sqrt((box.x1 - box.x0) * (box.y1 - box.y0)) * Math.min(4, 0.6 + edge) * colour });
  }
  out.sort((a, b) => b.score - a.score);
  return out.slice(0, max);
}

/** The rows of ink in a response map: bands of rows that carry ink, with empty rows between them. */
export function rowsOf(R, w, h, { minH = 8 } = {}) {
  const prof = new Float64Array(h);
  const clip = percentile(R, 0.995);
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = 0; x < w; x++) { const v = R[y * w + x]; s += v > clip ? clip : v; }
    prof[y] = s;
  }
  let peak = 0;
  for (const v of prof) if (v > peak) peak = v;
  if (peak <= 0) return [];
  const floor = 0.30 * peak;
  const out = [];
  let start = -1;
  for (let y = 0; y <= h; y++) {
    const on = y < h && prof[y] > floor;
    if (on && start < 0) start = y;
    if (!on && start >= 0) {
      if (y - start >= minH) out.push({ y0: start, y1: y - 1, h: y - start });
      start = -1;
    }
  }
  // A band can hold more than one row - a meter's date line sits close above its reading, and a bright patch welds a
  // monitor's three rows into one band. The digits are where the ink is densest, so keep the band's own peak region
  // and grow it while the profile stays near that peak: one row, not two.
  const tight = [];
  for (const b of out) {
    let p = 0, py = b.y0;
    for (let y = b.y0; y <= b.y1; y++) if (prof[y] > p) { p = prof[y]; py = y; }
    let y0 = py, y1 = py;
    while (y0 > b.y0 && prof[y0 - 1] > 0.45 * p) y0--;
    while (y1 < b.y1 && prof[y1 + 1] > 0.45 * p) y1++;
    if (y1 - y0 + 1 >= minH) tight.push({ y0, y1, h: y1 - y0 + 1 });
  }
  return tight;
}

/**
 * Where one row's digits actually are, and how much the row leans.
 *
 * `slope` is the tilt of the row: the digits' own ink centres drift down (or up) across the row when the meter was
 * held crooked, which on a three-digit number at 10 degrees is a fifth of a cell from the first digit to the last - far
 * more than a cell box can absorb. Straightening the whole photo was tried and did not survive the black corners it
 * filled; a per-cell vertical offset costs one multiply and moves nothing else.
 */
export function rowExtent(R, w, h, band) {
  const vals = [];
  for (let y = band.y0; y <= band.y1; y++) for (let x = 0; x < w; x += 2) vals.push(R[y * w + x]);
  if (!vals.length) return null;
  vals.sort((a, b) => a - b);
  const p97 = vals[Math.round(0.97 * (vals.length - 1))];
  const t = Math.max(MIN_SPREAD, 0.45 * p97);
  const tops = [], bots = [], cols = [];
  for (let x = 0; x < w; x++) {
    let top = -1, bot = -1, sy = 0, sw = 0;
    for (let y = band.y0; y <= band.y1; y++) {
      const v = R[y * w + x];
      if (v >= t) { if (top < 0) top = y; bot = y; sy += v * y; sw += v; }
    }
    if (top < 0) continue;
    tops.push(top); bots.push(bot);
    cols.push({ x, top, bot, cy: sy / sw });
  }
  if (cols.length < 3) return null;
  const at = (arr, p) => { const a = arr.slice().sort((p, q) => p - q); return a[Math.round(p * (a.length - 1))]; };
  const y0 = at(tops, 0.10), y1 = at(bots, 0.90);
  const ch = y1 - y0 + 1;
  if (ch < 8) return null;
  const tall = cols.filter(c => c.bot - c.top + 1 >= 0.55 * ch);
  if (tall.length < 2) return null;
  // Least squares of the ink centre against x, over the tall columns only: a printed label is shorter and sits on a
  // different line, and would drag the fit.
  let sx = 0, sy = 0, sxx = 0, sxy = 0, n = 0;
  for (const c of tall) { sx += c.x; sy += c.cy; sxx += c.x * c.x; sxy += c.x * c.cy; n++; }
  const den = n * sxx - sx * sx;
  const slope = Math.abs(den) < 1e-6 ? 0 : (n * sxy - sx * sy) / den;
  return { x0: tall[0].x, x1: tall[tall.length - 1].x, y0, y1, h: ch, slope: Math.max(-0.45, Math.min(0.45, slope)) };
}

/**
 * One row -> the number written in it, or null.
 *
 * The pitch is searched, not assumed: a meter draws its digits at one pitch and the reader does not know it, so it
 * tries every plausible one and keeps the arrangement that reads best. What makes an arrangement good is that every
 * cell is a confident digit *and* that the cells together cover the row's ink - a number that explains only part of
 * what is written there is not the number.
 */
export function readRowLearned(R, w, h, band, weights, floor = LEARNED_FLOOR, maxDigits = 8) {
  const ext = rowExtent(R, w, h, band);
  if (!ext) return null;
  const ch = ext.h;
  if (ch > 0.85 * h) return null;
  const ymid = (ext.y0 + ext.y1) / 2, xmid = (ext.x0 + ext.x1) / 2;
  let best = null;
  const PITCHES = 10;
  for (let pi = 0; pi < PITCHES; pi++) {
    const pitch = ch * (0.62 + pi * (1.62 - 0.62) / (PITCHES - 1));
    const cw = CELL_W_OF_PITCH * pitch;
    for (let li = 0; li < 4; li++) {
      const start = ext.x0 - li * 0.22 * pitch;
      let digits = '', minp = 1, cells = [];
      for (let k = 0; k < Math.min(5, maxDigits); k++) {
        const cx = start + k * pitch + cw / 2;
        if (cx - cw / 2 < 1 || cx + cw / 2 > w - 2) break;
        const dy = ext.slope * (cx - xmid);
        const box = { x0: cx - cw / 2, x1: cx + cw / 2, y0: ymid + dy - ch / 2, y1: ymid + dy + ch / 2 };
        const r = classify(cellFeature(R, w, h, box), weights);
        if (r.label === 'unsure' || r.prob < floor) break;
        digits += r.label;
        minp = Math.min(minp, r.prob);
        cells.push({ ...box, digit: r.label, prob: r.prob });
        // The cells must cover the ink: a layout that stops before the last digit of the row is a shorter number.
        const leftGap = start - ext.x0, rightGap = ext.x1 - (start + k * pitch + cw);
        if (leftGap > 0.45 * pitch || rightGap > 0.45 * pitch) continue;
        if (!best || digits.length > best.digits.length || (digits.length === best.digits.length && minp > best.minp)) {
          best = { digits, minp, cells: cells.slice(), pitch, x0: start, x1: start + k * pitch + cw };
        }
      }
    }
  }
  if (!best) return null;
  const text = best.digits;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  return {
    text, value, conf: Math.round(best.minp * 1000) / 1000, digits: text.length,
    x0: Math.round(best.x0), x1: Math.round(best.x1), y0: ext.y0, y1: ext.y1, h: ch,
    decimal: false, cells: best.cells,
  };
}

/** Every number one response map contains, best first. */
export function readAtLearned(R, w, h, weights, floor = LEARNED_FLOOR, maxDigits = 8) {
  let lines = [];
  for (const band of rowsOf(R, w, h)) {
    const line = readRowLearned(R, w, h, band, weights, floor, maxDigits);
    if (line) lines.push(line);
  }
  if (lines.length > 1) {                       // a reading is the largest thing on the display, not its date line
    const tallest = Math.max(...lines.map(l => l.h));
    lines = lines.filter(l => l.h >= 0.45 * tallest);
  }
  // Two rows can be read from the same digits twice when a band splits; keep the strongest per horizontal span.
  lines.sort((a, b) => b.h - a.h || a.y0 - b.y0);
  return { lines };
}

/**
 * Read a photograph with the learned stage.
 *
 * The display is looked for, but finding it is not load-bearing: every smooth panel is tried, and so is the whole
 * frame, and the reading that scores best wins. On these photographs the panel finder alone is exactly what used to
 * fail - it returns the tablecloth - so a reader that depends on it being right cannot work.
 */
export function readDisplayLearned(gray, w, h, { weights = WEIGHTS, floor = LEARNED_FLOOR, rotations = true, sat = null, kind = null, model = null } = {}) {
  const radii = [3, 6, 12, 24];
  const profile = modelFor(model);
  const score = lines => lines.reduce((s, l) => s + l.conf * Math.min(l.digits, 4) * Math.sqrt(l.h), 0);
  const tryOnce = (g, W, H) => {
    const cands = panels(g, W, H, 3, sat).map(p => ({ ...p }));
    cands.push({ x0: 0, y0: 0, x1: W - 1, y1: H - 1, score: 0 });
    let best = { lines: [], quality: 0, panel: null };
    for (const c of cands) {
      // A little margin inside the panel: its own frame is a bright edge and would be read as a row of ink.
      const mx = Math.round(0.02 * (c.x1 - c.x0)), my = Math.round(0.03 * (c.y1 - c.y0));
      const box = { x0: Math.min(c.x1, c.x0 + mx), y0: Math.min(c.y1, c.y0 + my), x1: Math.max(c.x0, c.x1 - mx), y1: Math.max(c.y0, c.y1 - my) };
      const view = crop(g, W, box);
      const R = inkResponseRadii(view.gray, view.w, view.h, radii);
      const { lines } = readAtLearned(R, view.w, view.h, weights, floor, profile.maxDigits);
      const shifted = lines.map(l => ({ ...l, x0: l.x0 + box.x0, x1: l.x1 + box.x0, y0: l.y0 + box.y0, y1: l.y1 + box.y0 }));
      const q = score(shifted);
      if (q > best.quality) best = { lines: shifted, quality: q, panel: c };
    }
    return best;
  };
  let best = tryOnce(gray, w, h);
  let rotated = 0;
  if (!best.lines.length && rotations) {
    for (const [times, deg] of [[1, 90], [3, 270], [2, 180]]) {
      const img = rotateQuarter(gray, w, h, times);
      const got = tryOnce(img.gray, img.w, img.h);
      if (got.quality > best.quality) { best = got; rotated = deg; }
      if (best.lines.length) break;
    }
  }
  let lines = best.lines.sort((a, b) => b.h - a.h || a.y0 - b.y0);
  // What the screen asked for is a check the reader gets for nothing. A monitor shows three rows of numbers; a glucose
  // meter shows one. So when she pressed سكر and the picture holds two rows of about the same size, this is not a
  // glucose reading and no number is offered - which is the check that would have stopped a monitor's pulse being
  // handed back as a glucose value on a real photograph.
  if (kind === 'G' && lines.length > 1) {
    const tallest = lines[0].h;
    if (lines.filter(l => l.h >= 0.8 * tallest).length > 1) lines = [];
  }
  if (kind === 'BP' && lines.length < 2) lines = [];
  return {
    lines,
    quality: Math.round(best.quality), rotated, panel: best.panel, reader: 'learned',
  };
}

/**
 * Read a grayscale photo. `reader` picks the stage: 'template' (the seven-segment grid decoder this project shipped) or
 * 'learned' (the digit classifier that replaces its reading step).
 *
 * The default is still 'template'. The learned stage is built and measured, and it is not switched on, because on the
 * family's eight photographs it produced confident wrong numbers - 61 for a display reading 10, and 87 for one reading
 * 147 in the build before it - while the grid decoder produced none. A reader that abstains on every real photo is
 * useless; a reader that answers wrongly is worse than useless (SAFETY.md 5), and that trade is not mine to make.
 * Flipping this default is one line, and it should happen when the numbers in docs/eval/README.md say it can.
 */
export function readDisplay(gray, w, h, opts = {}) {
  const { reader = 'template', ...rest } = opts;   // `model` may be a profile id ('GLM-74'), a name, or a profile
  if (reader === 'learned') return readDisplayLearned(gray, w, h, rest);
  if (reader === 'hybrid-agreed') return readDisplayTemplate(gray, w, h, { ...rest, weights: rest.weights || WEIGHTS, verify: true });
  // 'hybrid' is the grid decoder's front end with the classifier scoring each cell: the layout that already works on
  // a simulated capture, and the digit judgement that does not need the bars to be exactly where they were assumed.
  if (reader === 'hybrid') return readDisplayTemplate(gray, w, h, { ...rest, weights: rest.weights || WEIGHTS });
  // 'hybrid-agreed' is the same with every returned digit asked again at two boxes a few percent away. It is an option
  // and not the default because it removes the confident errors by removing almost every reading: 2 of 20 simulated
  // photos against the plain hybrid's 14. Worth measuring, not worth shipping blind.
  return readDisplayTemplate(gray, w, h, rest);
}
