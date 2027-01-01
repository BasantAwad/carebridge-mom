// Free, offline-capable device features. Arabic voice availability depends on the phone: verify on mom's device.
import { getAudioContext } from './audio.js';

export function speak(text) {
  try {
    if (!('speechSynthesis' in window)) return false;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'ar-EG';
    const v = speechSynthesis.getVoices().find(x => x.lang?.toLowerCase().startsWith('ar'));
    if (v) u.voice = v;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
    return true;
  } catch { return false; }
}

/** Short confirmation chime on every tap (SRAD accessibility requirement). Shares the app's one AudioContext,
 *  which the first tap unlocks, so a tap always makes a sound. */
export function chime() {
  try {
    navigator.vibrate?.(30);
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 660; g.gain.value = 0.08;
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.12);
  } catch { /* audio not available: ignore */ }
}
