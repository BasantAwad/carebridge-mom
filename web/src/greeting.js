// The morning line on this phone: loads the shared bank, remembers "off" for good, and builds the line for today.
// The server sends the same words by push when the app is closed (backend/app/scheduler.py::send_greeting).
import { h } from './dom.js';
import { localHour } from './ui-logic.js';
import { localDateKey } from './guard.js';
import { loadSettings } from './theme.js';
import { enqueue, uuid } from './db.js';
import { flushOutbox } from './sync.js';
import { lineForDate, shouldShowGreeting } from './greeting-logic.js';

// A service worker cannot read localStorage, so "off" is mirrored where it can see it. A cache entry, not a
// network call: switching the greeting off has to work with no connection at all.
export const PREFS_CACHE = 'cbm-prefs';
const OFF_KEY = 'greeting-off';

let bank = null;

/** Load shared/greetings.json (copied into web/ at deploy time, precached by the service worker). */
export async function loadGreetingBank() {
  try { bank = await (await fetch('./greetings.json')).json(); } catch { bank = null; }
  return bank;
}

/**
 * Switch the morning line on or off. The phone obeys at once (the line disappears and the service worker stops
 * showing a pushed one), and the same choice is queued for the server so it stops sending. Both are permanent:
 * nothing turns it back on but her tap.
 */
export async function setGreetingEnabled(on) {
  try {
    const c = await caches.open(PREFS_CACHE);
    if (on) await c.delete(OFF_KEY); else await c.put(OFF_KEY, new Response('1'));
  } catch { /* no Cache API (private mode): the line still hides, the push still stops via the server */ }
  try { await enqueue('greeting_pref', { id: uuid(), enabled: !!on }); flushOutbox(); } catch { /* outbox retries */ }
}

/** The line for today, or '' when it is not a morning, it is switched off, or the bank did not load. */
export function greetingCard(now = new Date()) {
  if (!shouldShowGreeting({ enabled: loadSettings().greet === 'on', hour: localHour(now) })) return '';
  const line = lineForDate(bank, localDateKey(now));
  // No button, no badge, no "tap to answer": it is a note from her daughter, not a task.
  return line ? h('div', { className: 'card greet' }, h('p', { textContent: line })) : '';
}
