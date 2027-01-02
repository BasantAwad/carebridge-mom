// The voice assistant's phone side (docs/DECISIONS.md ADR-014): what it records, where the clip goes, and the four
// honest ways it can be unavailable. The recording itself needs a browser; everything that decides what happens is
// pure and is tested here.
import test from 'node:test';
import assert from 'node:assert/strict';

import { MAX_CLIP_MS, MIN_CLIP_MS, askWithClip, askWithText, canRecord, clipTooShort, consentGiven, errorKind,
  giveConsent, markMicNote, micNoteNeeded, recordClip, voiceErrorText, voiceMime, voiceState, voiceStatus } from '../src/voice.js';

// Node has no localStorage/sessionStorage; the module reads them lazily, so a small stub is enough.
const store = () => {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) };
};
globalThis.localStorage = store();
globalThis.sessionStorage = store();

const T = {
  voiceNoMic: 'no-mic', voiceUnsupported: 'unsupported', voiceOffline: 'offline', voiceOffServer: 'off',
  voiceShort: 'short', voiceFailed: 'failed',
};

const Rec = (...supported) => {
  const R = function () {};
  R.isTypeSupported = m => supported.includes(m);
  return R;
};

test('the clip is recorded in the container the phone can actually produce', () => {
  assert.deepEqual(voiceMime(Rec('audio/mp4')), { mime: 'audio/mp4', ext: 'm4a' });          // iOS
  assert.deepEqual(voiceMime(Rec('audio/webm;codecs=opus')), { mime: 'audio/webm;codecs=opus', ext: 'webm' });
  assert.deepEqual(voiceMime(Rec()), { mime: '', ext: 'bin' });                              // let the browser choose
  assert.deepEqual(voiceMime(undefined), { mime: '', ext: 'bin' });
});

test('a page with no recorder never offers to record', () => {
  assert.equal(canRecord({ mediaDevices: { getUserMedia() {} } }, Rec()), true);
  assert.equal(canRecord({}, Rec()), false);
  assert.equal(canRecord({ mediaDevices: { getUserMedia() {} } }, undefined), false);
});

test('consent is remembered, and a broken store does not throw', () => {
  globalThis.localStorage = store();
  assert.equal(consentGiven(), false);
  giveConsent();
  assert.equal(consentGiven(), true);
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(consentGiven(broken), false);
  assert.doesNotThrow(() => giveConsent(broken));
});

test('the microphone note is shown once per launch, not once per recording', () => {
  const s = store();
  assert.equal(micNoteNeeded(s), true);
  markMicNote(s);
  assert.equal(micNoteNeeded(s), false);
});

test('the four ways it can be unavailable are each a different state', () => {
  const ready = { enabled: true, available: true };
  assert.equal(voiceState({ status: ready, consent: true }), 'ready');
  assert.equal(voiceState({ status: { enabled: true, available: false }, consent: true }), 'off');  // no model on the server
  assert.equal(voiceState({ status: { enabled: false, available: false }, consent: true }), 'off'); // switched off
  assert.equal(voiceState({ status: undefined, consent: true }), 'off');                            // status not fetched yet
  assert.equal(voiceState({ status: ready, consent: true, canRecord: false }), 'unsupported');
  assert.equal(voiceState({ status: ready, consent: true, online: false }), 'offline');
  assert.equal(voiceState({ status: ready, consent: false }), 'ask');                               // nothing leaves before she agrees
  assert.equal(voiceState({ status: ready, consent: true, busy: true }), 'busy');
});

test('a tap is not a sentence', () => {
  assert.equal(clipTooShort(MIN_CLIP_MS - 1), true);
  assert.equal(clipTooShort(MIN_CLIP_MS), false);
  assert.equal(clipTooShort(MAX_CLIP_MS), false);
});

test('a refused microphone is told apart from a broken one', () => {
  assert.equal(errorKind({ name: 'NotAllowedError' }), 'denied');
  assert.equal(errorKind({ name: 'NotFoundError' }), 'unsupported');
  assert.equal(errorKind({ name: 'NotReadableError' }), 'unsupported');
  assert.equal(errorKind(new Error('boom')), 'server');
});

test('every failure has a sentence, and it is the Arabic one from i18n', () => {
  for (const [kind, text] of Object.entries({ denied: 'no-mic', unsupported: 'unsupported', offline: 'offline',
    off: 'off', short: 'short', rejected: 'short', server: 'failed', anything: 'failed' })) {
    assert.equal(voiceErrorText(kind, T), text);
  }
});

test('the clip is posted as audio, with the token and the caregiver word', async () => {
  globalThis.localStorage = store();
  globalThis.localStorage.setItem('cbm_url', 'https://home.example');
  globalThis.localStorage.setItem('cbm_token', 'tok');
  globalThis.localStorage.setItem('cbm_ui', JSON.stringify({ cg: 'بنتي' }));
  const seen = [];
  const fake = async (url, opts) => { seen.push({ url, opts }); return { ok: true, status: 200, json: async () => ({ reply: 'x' }) }; };
  const blob = new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mp4' });
  const out = await askWithClip(blob, fake);
  assert.equal(out.reply, 'x');
  assert.equal(seen[0].url, 'https://home.example/v1/voice/ask?cg=%D8%A8%D9%86%D8%AA%D9%8A');
  assert.equal(seen[0].opts.method, 'POST');
  assert.equal(seen[0].opts.headers.Authorization, 'Bearer tok');
  assert.equal(seen[0].opts.headers['Content-Type'], 'audio/mp4');
  assert.equal(seen[0].opts.body, blob);
});

test('typed questions use the same endpoint as JSON', async () => {
  const seen = [];
  const fake = async (url, opts) => { seen.push(opts); return { ok: true, status: 200, json: async () => ({ reply: 'y' }) }; };
  await askWithText('آخر قياس كام', fake);
  assert.equal(seen[0].headers['Content-Type'], 'application/json');
  assert.deepEqual(JSON.parse(seen[0].body), { text: 'آخر قياس كام' });
});

test('server failures keep their meaning instead of becoming a generic error', async () => {
  const reply = (status) => async () => ({ ok: status < 400, status, json: async () => ({}) });
  await assert.rejects(askWithClip(new Blob(['x']), reply(503)), e => e.kind === 'off');
  await assert.rejects(askWithClip(new Blob(['x']), reply(422)), e => e.kind === 'rejected');
  await assert.rejects(askWithClip(new Blob(['x']), reply(500)), e => e.kind === 'server');
  await assert.rejects(askWithText('x', reply(503)), e => e.kind === 'off');
});

test('with no server configured nothing is asked and nothing is recorded', async () => {
  globalThis.localStorage = store();
  let called = false;
  const st = await voiceStatus(async () => { called = true; return { ok: true, json: async () => ({ available: true }) }; });
  assert.equal(called, false);
  assert.equal(st.available, false);
  assert.equal(st.reason, 'no-server');
});

test('status is what the server says, and an unreachable server is not an available one', async () => {
  globalThis.localStorage = store();
  globalThis.localStorage.setItem('cbm_url', 'https://home.example');
  globalThis.localStorage.setItem('cbm_token', 'tok');
  const ok = await voiceStatus(async () => ({ ok: true, status: 200, json: async () => ({ enabled: true, available: true, max_seconds: 12 }) }));
  assert.equal(ok.available, true);
  const down = await voiceStatus(async () => { throw new Error('offline'); });
  assert.equal(down.available, false);
  assert.equal(down.reason, 'offline');
  const noModel = await voiceStatus(async () => ({ ok: true, status: 200, json: async () => ({ enabled: true, available: false }) }));
  assert.equal(noModel.available, false);
});

test('recording stops itself, and the microphone is released even when it does', async () => {
  const tracks = [];
  const stream = { getTracks: () => tracks };
  const nav = { mediaDevices: { getUserMedia: async () => { tracks.push({ stop() { tracks.stopped = true; } }); return stream; } } };
  class FakeRec {
    static isTypeSupported() { return true; }
    constructor(s, opts) { this.mimeType = opts.mimeType; this.chunks = 0; }
    start() { setTimeout(() => { this.ondataavailable?.({ data: new Blob(['abc']) }); this.stop(); }, 1); }
    stop() { this.onstop?.(); }
  }
  let stopFn = null;
  const { blob, ms } = await recordClip({ nav, Rec: FakeRec, maxMs: 50, onStop: s => { stopFn = s; } });
  assert.equal(blob.size, 3);
  assert.equal(typeof stopFn, 'function');
  assert.ok(ms >= 0);
  assert.equal(tracks.stopped, true);
});
