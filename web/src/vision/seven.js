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
export function segmentBand(mask, w, band, span) {
  const ch = band.h;
  const cw = Math.max(6, Math.round(CELL_ASPECT * ch));
  const s = maskIntegral(mask, w, band.y1 + 2);
  const W = w + 1, H = band.y1 + 3;
  let best = null, bestScore = -Infinity;
  // The digits start at the first tall column of ink - but a "1" is one stroke at the right edge of its cell, so the
  // cell that holds it starts up to a cell before the ink does. Both the pitch and that lead-in are searched.
  for (let f = 1.02; f <= 1.60; f += 0.02) {
    const pitch = cw * f;
    for (let lead = 0; lead <= Math.round(0.8 * cw); lead += 2) {
      const start = span.x0 - lead;
      if (start < 0) continue;
      const n = Math.max(1, Math.ceil((span.x1 - start + 1) / pitch));
      if (n > 8 || start + (n - 1) * pitch + cw > w) continue;
      const cells = [];
      for (let k = 0; k < n; k++) cells.push(scoreCell(s, W, H, Math.round(start + k * pitch), band.y0, cw, ch));
      // Each cell scores by how far it clears the confidence floor, so a layout is not made better by adding a
      // doubtful digit at the end of the number.
      const total = cells.reduce((a, c) => a + (c.score - DIGIT_MIN_CONF), 0);
      if (total > bestScore) { bestScore = total; best = cells; }
    }
  }
  return best || [];
}

/** A band -> the number written in it, or null when any digit of it is doubtful. */
export function readBand(mask, w, band, parts) {
  const cells = segmentBand(mask, w, band, parts);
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

/** Every number one mask contains. */
export function readAt(mask, w, h) {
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
    const line = readBand(mask, w, digitBand, { x0: g.x0, x1: g.x1, dots });
    if (line) lines.push(line);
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
export function readDisplay(gray, w, h, { enough = 3.4, accept = lines => (lines.length ? 1 : 0) } = {}) {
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
      const lines = readAt(toneMask(view.gray, view.w, view.h, { dark, t }), view.w, view.h).lines;
      const quality = score(lines);
      if (quality > best.quality) best = { lines, quality, rotated: deg, dark, panel };
      if (best.quality >= enough) break;
    }
    if (best.quality >= enough) break;
  }
  return { lines: best.lines.sort((a, b) => b.h - a.h || a.y0 - b.y0), quality: round(best.quality), rotated: best.rotated, dark: best.dark, panel: best.panel };
}
