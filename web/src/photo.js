// A photo for a reading or a medication (docs/DECISIONS.md ADR-011).
// It stays on this phone: it is never put in the outbox and never sent to the server or anywhere else, so a
// picture of a meter or a box cannot leak. The picture is downscaled before it is stored, because an untouched
// iPhone camera photo is several megabytes and the phone has to keep months of them.
//
// Nothing here reads the picture. There is no OCR: the app never claims a number or a drug came from a photo,
// and a value is only ever the one she typed (SAFETY.md 5).
import { T } from './i18n.js';
import { btn, h } from './dom.js';
import { del, get, put } from './db.js';

export const MAX_EDGE = 1280;   // long edge, px: enough to read a meter display or a box, ~150 KB as JPEG
export const QUALITY = 0.72;

/** Fit inside maxEdge keeping the aspect ratio. Never upscales, never returns 0. */
export function fitDims(w, h, maxEdge = MAX_EDGE) {
  const width = Math.max(1, Math.round(Number(w) || 0)), height = Math.max(1, Math.round(Number(h) || 0));
  const longest = Math.max(width, height);
  if (longest <= maxEdge) return { width, height };
  const k = maxEdge / longest;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

export const photoKey = (ownerType, ownerId) => `${ownerType}:${ownerId}`;

const urlCache = new WeakMap();
/** One object URL per blob, reused across re-renders (no leak, no flicker). */
function blobUrl(blob) {
  let u = urlCache.get(blob);
  if (!u) { u = URL.createObjectURL(blob); urlCache.set(blob, u); }
  return u;
}

/** iOS hands back HEIC or a 4 MB JPEG with EXIF rotation; a canvas normalises both to a small upright JPEG. */
async function sourceOf(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch { try { return await createImageBitmap(file); } catch { /* fall through to <img> */ } }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  try {
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    img._url = url;
    return img;
  } catch (e) { URL.revokeObjectURL(url); throw e; }
}

export async function shrink(file, maxEdge = MAX_EDGE, quality = QUALITY) {
  const src = await sourceOf(file);
  try {
    const { width, height } = fitDims(src.width, src.height, maxEdge);
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    canvas.getContext('2d').drawImage(src, 0, 0, width, height);
    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', quality));
    if (!blob) throw new Error('photo: canvas produced no image');
    return { blob, width, height, taken_at_utc: new Date().toISOString() };
  } finally {
    src.close?.();
    if (src._url) URL.revokeObjectURL(src._url);
  }
}

/** Store the photo under the record it was taken for. One photo per record: a retake replaces it. */
export async function savePhoto(ownerType, ownerId, shot) {
  const rec = { id: photoKey(ownerType, ownerId), owner_type: ownerType, owner_id: ownerId,
    blob: shot.blob, width: shot.width, height: shot.height, taken_at_utc: shot.taken_at_utc || new Date().toISOString() };
  await put('photos', rec);
  return rec;
}
export const getPhoto = (ownerType, ownerId) => get('photos', photoKey(ownerType, ownerId));
export const deletePhoto = (ownerType, ownerId) => del('photos', photoKey(ownerType, ownerId));

/** Photos for a list of record ids, as a Map id -> record. Missing ids are simply absent. */
export async function photoMap(ownerType, ids) {
  const out = new Map();
  await Promise.all((ids || []).filter(Boolean).map(async id => {
    try { const p = await getPhoto(ownerType, id); if (p) out.set(id, p); } catch { /* no photo */ }
  }));
  return out;
}

/** Small tappable thumbnail. The button is the 64 px target; the image inside is decoration. */
export function photoThumb(record, { onClick, label = T.photoAlt } = {}) {
  const img = h('img', { src: blobUrl(record.blob), alt: '', width: 96, height: 72 });
  const b = h('button', { className: 'thumb', type: 'button', onclick: onClick, ariaLabel: label }, img);
  b.setAttribute('aria-label', label);
  return b;
}

/** Big picture over the screen, with the two things she may want next: another photo, or none. */
export function photoViewer(record, { onRetake, onRemove, onClose } = {}) {
  const close = () => { box.remove(); onClose?.(); };
  const box = h('div', { className: 'viewer', role: 'dialog', ariaModal: 'true' },
    h('img', { src: blobUrl(record.blob), alt: T.photoAlt }),
    h('p', { className: 'small-note', textContent: fmtTaken(record.taken_at_utc) }),
    h('div', { className: 'viewer-actions' },
      btn(T.close, close, 'ghost small'),
      onRetake ? btn(T.photoRetake, () => { close(); onRetake(); }, 'small') : '',
      onRemove ? btn(T.photoRemove, () => { close(); onRemove(); }, 'ghost small') : ''));
  box.addEventListener('click', e => { if (e.target === box) close(); });   // tapping the dark area closes it too
  document.body.append(box);
  return box;
}

const fmtTaken = iso => {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleString('ar-EG', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
};

function fileInput(camera) {
  const i = h('input', { type: 'file', accept: 'image/*', hidden: true });
  // `capture` opens the camera app directly instead of the Photo Library menu. iOS honours it in the installed
  // home-screen app too; the plain input beside it is the way to a picture she already has.
  if (camera) i.setAttribute('capture', 'environment');
  return i;
}

/** The camera control on a form: «صوّر» (camera), «من الصور» (library), then thumbnail + retake + remove.
 *  It holds the shot in memory only; the caller stores it with the record it belongs to. */
export function photoField({ label = T.photoTake, guide = false } = {}) {
  let pending = null;
  const el = h('div', { className: 'photo-field' });
  const cam = fileInput(true), lib = fileInput(false);
  const pick = async input => {
    const file = input.files?.[0];
    input.value = '';                       // choosing the same photo twice must fire again
    if (!file) return;
    try { pending = await shrink(file); render(); }
    catch { pending = null; render(); }
  };
  cam.onchange = () => pick(cam);
  lib.onchange = () => pick(lib);
  function render() {
    const head = h('p', { className: 'photo-label', textContent: label });
    const row = h('div', { className: 'photo-row' });
    if (pending) {
      row.append(
        photoThumb({ blob: pending.blob, taken_at_utc: pending.taken_at_utc }, { onClick: () => photoViewer(pending, {
          onRetake: () => cam.click(), onRemove: () => { pending = null; render(); } }) }),
        h('div', { className: 'photo-actions' },
          btn(T.photoRetake, () => cam.click(), 'ghost small'),
          btn(T.photoRemove, () => { pending = null; render(); }, 'ghost small')));
    } else {
      row.append(btn(T.photoTake, () => cam.click(), 'small'), btn(T.photoFromLibrary, () => lib.click(), 'ghost small'));
    }
    el.replaceChildren(head, row, h('p', { className: 'small-note', textContent: T.photoStaysLocal }), cam, lib);
  }
  render();
  // open(): the caller opens the camera itself, inside the tap that brought her here (iOS ignores a click() that
  // arrives after an await or a re-render).
  return { el, shot: () => pending, clear: () => { pending = null; render(); }, open: () => cam.click() };
}
