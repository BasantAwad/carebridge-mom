// One shared AudioContext for the whole app.
// Browsers refuse to start audio until the page has had a real gesture, so we unlock on the first tap or key press
// and then KEEP the context alive (never close it) so the dose alarm can sound later with no further tap.
let ctx = null;
let unlocked = false;

export function getAudioContext() {
  if (ctx) return ctx;
  const C = window.AudioContext || window.webkitAudioContext;
  if (!C) return null;
  try { ctx = new C(); } catch { ctx = null; }
  return ctx;
}

/** Call from inside a real gesture. Safe to call as often as you like. True when the context is running. */
export async function unlockAudio() {
  const c = getAudioContext();
  if (!c) return false;
  try {
    if (c.state === 'suspended') await c.resume();
    // iOS only counts audio that actually played inside the gesture: one silent sample is enough.
    const buf = c.createBuffer(1, 1, c.sampleRate), src = c.createBufferSource();
    src.buffer = buf; src.connect(c.destination); src.start(0);
    unlocked = c.state === 'running';
  } catch { unlocked = false; }
  return unlocked;
}

/** Is audio usable right now? (Diagnostics screen, and the alarm's fallback.) */
export const audioReady = () => !!(ctx && ctx.state === 'running');

/** Was audio ever unlocked in this page? */
export const audioUnlocked = () => unlocked;

/**
 * Keep the context usable for the life of the page. Every gesture re-resumes a context the browser suspended
 * (iOS suspends it when the app goes to the background), so a later alarm is not silent.
 */
export function installAudioUnlock(target = document) {
  const wake = () => {
    const c = getAudioContext();
    if (c && c.state === 'suspended') c.resume().catch(() => {});
    if (!unlocked) unlockAudio();
  };
  for (const ev of ['pointerdown', 'touchstart', 'keydown']) target.addEventListener(ev, wake, { passive: true });
}
