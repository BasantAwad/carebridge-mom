// The alarm itself: a two-tone siren on a loop, vibration, and a full-screen layer she cannot miss.
// Sound comes from the shared AudioContext (audio.js) so it is already unlocked by the tap that opened the app.
import { T } from './i18n.js';
import { btn, h } from './dom.js';
import { audioReady, getAudioContext, unlockAudio } from './audio.js';

const CYCLE_MS = 1500;                    // one ring cycle
const TONES = [880, 660];                 // alternating, close to a house alarm rather than a phone melody
const VIBRATE = [500, 200, 500, 200, 500];

let timer = null, ringing = false, wakeLock = null;

function beep(c, freq, at, dur) {
  const o = c.createOscillator(), g = c.createGain();
  o.type = 'square';                      // a square wave carries on a small speaker far better than a sine
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(0.18, at + 0.02);   // ramped: no click, no clipping
  g.gain.setValueAtTime(0.18, at + dur - 0.03);
  g.gain.linearRampToValueAtTime(0, at + dur);
  o.connect(g); g.connect(c.destination);
  o.start(at); o.stop(at + dur + 0.02);
}

function cycle() {
  const c = getAudioContext();
  if (!c || c.state !== 'running') return false;
  const t0 = c.currentTime;
  beep(c, TONES[0], t0, 0.4);
  beep(c, TONES[1], t0 + 0.5, 0.4);
  beep(c, TONES[0], t0 + 1.0, 0.3);
  return true;
}

function buzz() {
  try { navigator.vibrate?.(VIBRATE); } catch { /* iOS has no vibration API for the web: the screen still shows */ }
}

async function keepScreenAwake() {
  try {
    if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
  } catch { wakeLock = null; }            // not supported, or the page is not visible: harmless
}

function releaseScreen() {
  try { wakeLock?.release?.(); } catch { /* already gone */ }
  wakeLock = null;
}

/** Start ringing. Returns true when the siren is actually audible (the screen shows either way). */
export async function startAlarm() {
  if (ringing) return audioReady();
  ringing = true;
  // Not awaited: on a device where resume() never settles, the screen and the retry below must still happen.
  unlockAudio().catch(() => {});
  const audible = cycle();
  buzz();
  // Keeps trying every cycle: a context the browser suspended (iOS backgrounding) rings again once she touches the
  // screen, without her having to work out why it went quiet.
  timer = setInterval(() => { if (cycle()) buzz(); }, CYCLE_MS);
  keepScreenAwake();
  return audible;
}

function stopToneOnly() { if (timer) { clearInterval(timer); timer = null; } }

/** Stop the siren and the vibration. The dose stays unlogged: stopping the noise never records anything. */
export function stopAlarm() {
  ringing = false;
  stopToneOnly();
  try { navigator.vibrate?.(0); } catch { /* ignore */ }
  releaseScreen();
}

export const isRinging = () => ringing;

/**
 * The full-screen alarm. Two buttons only: record the dose, or quiet it. Both stop the sound;
 * only the first one logs anything.
 */
export function alarmOverlay(slot, { onTaken, onDismiss }) {
  const el = h('div', { className: 'alarm' },
    h('p', { className: 'alarm-kicker', textContent: T.alarmTitle }),
    h('p', { className: 'alarm-time', textContent: slot.time }),
    h('p', { className: 'alarm-med', textContent: slot.med?.name_ar || slot.med?.name_en || '' }),
    h('p', { className: 'alarm-hint', textContent: T.alarmHint }),
    btn(T.taken, onTaken, 'green'),
    btn(T.alarmDismiss, onDismiss, 'ghost'));
  el.setAttribute('role', 'alertdialog');
  el.setAttribute('aria-modal', 'true');
  el.setAttribute('aria-label', T.alarmTitle);
  // If the browser suspended audio (iOS after backgrounding), her first touch on the alarm resumes it.
  el.addEventListener('pointerdown', () => { if (ringing && !audioReady()) { unlockAudio().then(() => cycle()); } }, { passive: true });
  document.body.append(el);
  return el;
}
