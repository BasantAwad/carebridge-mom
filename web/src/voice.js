// The voice assistant on the phone (docs/DECISIONS.md ADR-014).
//
// What happens here, in order, and nothing else: she taps, the phone records at most 8 seconds, the clip is posted to
// the family's own server, the server answers from what is already logged, and the phone reads the answer out with
// the device's own voice. The clip is never stored on the phone, never cached by the service worker, and the app
// says in one line where it goes before it asks for the microphone.
//
// Two platform facts shape this file (checked 2027-01-02, sources in ADR-014):
// - A Home Screen web app on iOS asks for the microphone again on every launch (WebKit bug 327237), so the first
//   recording of each launch explains the prompt instead of letting it look like a fault.
// - After an out-of-app link sheet is opened and dismissed, getUserMedia can refuse instantly with NotAllowedError
//   until the app is force-quit (WebKit bug 332895), so a refusal always tells her the way out.
import { cfg } from './sync.js';

export const MAX_CLIP_MS = 8000;          // the button stops itself; the server allows 12 s
export const MIN_CLIP_MS = 400;           // shorter than this is a tap, not a sentence
export const CONSENT_KEY = 'cbm_voice_consent';
const ASKED_THIS_LAUNCH = 'cbm_voice_mic_note';

/** What MediaRecorder will actually produce. iOS records mp4, Android/Chrome webm; '' lets the browser choose. */
export function voiceMime(Rec = globalThis.MediaRecorder) {
  if (!Rec || typeof Rec.isTypeSupported !== 'function') return { mime: '', ext: 'bin' };
  for (const m of ['audio/mp4', 'audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/webm']) {
    if (Rec.isTypeSupported(m)) return { mime: m, ext: m.startsWith('audio/mp4') ? 'm4a' : 'webm' };
  }
  return { mime: '', ext: 'bin' };
}

/** Can this page record at all? Asked before a tile is offered, never after a tap. */
export function canRecord(nav = globalThis.navigator, Rec = globalThis.MediaRecorder) {
  return !!(nav && nav.mediaDevices && typeof nav.mediaDevices.getUserMedia === 'function' && Rec);
}

export const consentGiven = (store = globalThis.localStorage) => {
  try { return store.getItem(CONSENT_KEY) === 'yes'; } catch { return false; }
};
export const giveConsent = (store = globalThis.localStorage) => {
  try { store.setItem(CONSENT_KEY, 'yes'); } catch { /* storage unavailable: asked again next time, which is safe */ }
};

/** The one line to show before the first recording of this launch: the prompt is coming, and why. */
export function micNoteNeeded(store = globalThis.sessionStorage) {
  try { return store.getItem(ASKED_THIS_LAUNCH) !== '1'; } catch { return true; }
}
export function markMicNote(store = globalThis.sessionStorage) {
  try { store.setItem(ASKED_THIS_LAUNCH, '1'); } catch { /* ignore */ }
}

/**
 * What the tile and the screen should do right now. Pure, so the four ways this feature can be unavailable are
 * decided in one place and tested: the server has no model, the phone has no recorder, there is no network, and
 * she has not agreed yet.
 */
export function voiceState({ status, online = true, consent = false, canRecord: rec = true, busy = false } = {}) {
  if (busy) return 'busy';
  if (!status || status.enabled === false || status.available === false) return 'off';
  if (!rec) return 'unsupported';
  if (!online) return 'offline';
  if (!consent) return 'ask';
  return 'ready';
}

export const clipTooShort = ms => !(ms >= MIN_CLIP_MS);

/** Server or browser error -> the sentence she reads. Never a code, never a silent failure. */
export function voiceErrorText(kind, T) {
  switch (kind) {
    case 'denied': return T.voiceNoMic;
    case 'unsupported': return T.voiceUnsupported;
    case 'offline': return T.voiceOffline;
    case 'off': return T.voiceOffServer;
    case 'short': return T.voiceShort;
    case 'rejected': return T.voiceShort;
    case 'server': return T.voiceFailed;
    default: return T.voiceFailed;
  }
}

/** getUserMedia / MediaRecorder failure -> the kind above. */
export function errorKind(err) {
  const name = String(err?.name || err?.message || err || '');
  if (/NotAllowed|SecurityError|Permission/i.test(name)) return 'denied';
  if (/NotFound|NotSupported|Overconstrained/i.test(name)) return 'unsupported';
  if (/NotReadable|AbortError/i.test(name)) return 'unsupported';
  return 'server';
}

const cgWord = () => { try { return JSON.parse(localStorage.getItem('cbm_ui') || '{}').cg || 'بنتي'; } catch { return 'بنتي'; } };

/** Is the assistant switched on, and can it hear? Cheap, and it is what keeps the microphone prompt away. */
export async function voiceStatus(fetchImpl = globalThis.fetch) {
  if (!cfg.url || !cfg.token) return { available: false, enabled: false, reason: 'no-server' };
  try {
    const r = await fetchImpl(`${cfg.url}/v1/voice/status`, { headers: { Authorization: `Bearer ${cfg.token}` } });
    if (!r.ok) return { available: false, enabled: true, reason: `HTTP ${r.status}` };
    return await r.json();
  } catch {
    return { available: false, enabled: true, reason: 'offline' };
  }
}

function post(fetchImpl, body, contentType) {
  const q = `?cg=${encodeURIComponent(cgWord())}`;
  return fetchImpl(`${cfg.url}/v1/voice/ask${q}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': contentType },
    body,
  });
}

/** One turn with a clip. Resolves to {heard, reply, intent, confident}. Throws with a `kind` for the UI. */
export async function askWithClip(blob, fetchImpl = globalThis.fetch) {
  const r = await post(fetchImpl, blob, blob.type || 'audio/mp4');
  if (r.status === 422) throw Object.assign(new Error('rejected'), { kind: 'rejected' });
  if (r.status === 503) throw Object.assign(new Error('off'), { kind: 'off' });
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { kind: 'server' });
  return r.json();
}

/** The same turn, typed: for a refused microphone and for anyone who would rather write. */
export async function askWithText(text, fetchImpl = globalThis.fetch) {
  const r = await post(fetchImpl, JSON.stringify({ text }), 'application/json');
  if (r.status === 503) throw Object.assign(new Error('off'), { kind: 'off' });
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { kind: 'server' });
  return r.json();
}

/** Just the words, for the chat: the clip is transcribed and nothing is answered (backend ?mode=transcribe). */
export async function transcribeClip(blob, fetchImpl = globalThis.fetch) {
  const r = await fetchImpl(`${cfg.url}/v1/voice/ask?mode=transcribe&cg=${encodeURIComponent(cgWord())}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.token}`, 'Content-Type': blob.type || 'audio/mp4' },
    body: blob,
  });
  if (r.status === 503) throw Object.assign(new Error('off'), { kind: 'off' });
  if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status}`), { kind: 'server' });
  return r.json();     // {heard, confidence, seconds, engine}
}

/**
 * Record one clip. Resolves {blob, ms}; the caller posts it and the clip is then dropped with the page state.
 * `signalStop` lets the stop button end it early. Tracks are always stopped, so the phone's microphone indicator
 * goes away even when something fails.
 */
export async function recordClip({ maxMs = MAX_CLIP_MS, nav = globalThis.navigator, Rec = globalThis.MediaRecorder,
  now = () => Date.now(), onStop } = {}) {
  const stream = await nav.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 } });
  const { mime } = voiceMime(Rec);
  let rec;
  try {
    rec = new Rec(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 });
  } catch (err) {
    stream.getTracks().forEach(t => t.stop());
    throw err;
  }
  const chunks = [];
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise(res => { rec.onstop = res; });
  const startedAt = now();
  rec.start();
  const timer = setTimeout(() => { try { rec.stop(); } catch { /* already stopped */ } }, maxMs);
  const stop = () => { try { rec.stop(); } catch { /* already stopped */ } };
  onStop?.(stop);
  try {
    await stopped;
  } finally {
    clearTimeout(timer);
    stream.getTracks().forEach(t => t.stop());
  }
  const ms = Math.max(0, now() - startedAt);
  return { blob: new Blob(chunks, { type: rec.mimeType || mime || 'audio/mp4' }), ms };
}
