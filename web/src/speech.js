// Free, offline-capable device features. Arabic voice availability depends on the phone: verify on mom's device.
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

let ctx;
/** Short confirmation chime on every tap (SRAD accessibility requirement). */
export function chime() {
  try {
    navigator.vibrate?.(30);
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = 660; g.gain.value = 0.08;
    o.connect(g); g.connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.12);
  } catch { /* audio not available: ignore */ }
}
