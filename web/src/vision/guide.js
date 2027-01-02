// The guide box: she frames the display inside a rectangle, and only what is inside the rectangle is read.
//
// Why this exists: on a real photograph the hardest part is not the digits, it is finding the glass. The panel finder
// returned the tablecloth, then a box that was not the display, and the reader read a printed date line as a glucose
// value (docs/eval/mom-meters/README.md). A box she aligns to removes that whole problem: the display is where she put
// it, the crop is known, and the reader has a cell grid to fit instead of a scene to search.
//
// Two rules this file is built to keep:
//   * it does not replace the automatic path. `readDisplay` is unchanged and the eight photographs are still measured
//     with it. This is an extra input mode, chosen by the caller.
//   * no number is claimed for it until there are photographs actually taken through a box. Until then every number it
//     produces is unmeasured, and the docs say so.
//
// Platform note: the app opens the phone's own camera (`<input capture="environment">`), which means nothing of ours is
// on that screen - a native camera cannot be given an overlay. So the box is applied either after the shot (a crop step
// with a movable frame) or with an in-app camera, and which of the two is a product decision, not a vision one.
import { readDisplay } from './seven.js';

/** The box, as fractions of the frame: centred, a little wider than tall, which is the shape of every meter display. */
export const GUIDE_BOX = { x0: 0.10, y0: 0.22, x1: 0.90, y1: 0.78 };

/** The guide box in pixels for a frame of this size. */
export function guideBox(w, h, box = GUIDE_BOX) {
  const x0 = Math.round(box.x0 * w), x1 = Math.round(box.x1 * w);
  const y0 = Math.round(box.y0 * h), y1 = Math.round(box.y1 * h);
  return {
    x0: Math.max(0, Math.min(w - 2, x0)), y0: Math.max(0, Math.min(h - 2, y0)),
    x1: Math.max(1, Math.min(w - 1, x1)), y1: Math.max(1, Math.min(h - 1, y1)),
  };
}

/**
 * A box dragged into place, kept legal: inside the frame, and never smaller than a tenth of it in either direction.
 * Separated from the dragging itself so the arithmetic can be tested without a browser, which is the only part of this
 * that can be tested here.
 */
export function clampBox(box, w, h, { min = 0.10 } = {}) {
  const minW = Math.max(8, min * w), minH = Math.max(8, min * h);
  let x0 = Math.min(Number(box.x0) || 0, w - minW), y0 = Math.min(Number(box.y0) || 0, h - minH);
  let x1 = Math.max(Number(box.x1) || minW, x0 + minW), y1 = Math.max(Number(box.y1) || minH, y0 + minH);
  x0 = Math.max(0, Math.min(w - minW, x0)); y0 = Math.max(0, Math.min(h - minH, y0));
  x1 = Math.max(x0 + minW, Math.min(w, x1)); y1 = Math.max(y0 + minH, Math.min(h, y1));
  return { x0: Math.round(x0), y0: Math.round(y0), x1: Math.round(x1), y1: Math.round(y1) };
}

/** A drag from one corner to the other, as a box: the gesture the crop step is made of. */
export function boxFromDrag(ax, ay, bx, by, w, h) {
  return clampBox({ x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) }, w, h);
}

/** The pixels inside the box, and nothing else. Outside is not blanked, it is not carried: the reader cannot see it. */
export function cropToBox(gray, w, h, box) {
  const b = box || guideBox(w, h);
  const cw = b.x1 - b.x0 + 1, ch = b.y1 - b.y0 + 1;
  const out = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) {
    const src = (b.y0 + y) * w + b.x0;
    out.set(gray.subarray(src, src + cw), y * cw);
  }
  return { gray: out, w: cw, h: ch, box: b };
}

/**
 * Read a photograph the way the guide box asks: crop to the box, then read the crop. `reader` picks the stage and is
 * passed straight through, so the automatic path can be measured on the same crop and the two compared.
 */
export function readGuide(gray, w, h, { box, reader = 'template', ...opts } = {}) {
  const crop = cropToBox(gray, w, h, box);
  const got = readDisplay(crop.gray, crop.w, crop.h, { reader, ...opts });
  // The lines come back in the crop's own coordinates; put them back in the photo's so the caller can draw them.
  const lines = got.lines.map(l => ({ ...l, x0: l.x0 + crop.box.x0, x1: l.x1 + crop.box.x0, y0: l.y0 + crop.box.y0, y1: l.y1 + crop.box.y0 }));
  return { ...got, lines, box: crop.box, measured: false };
}
