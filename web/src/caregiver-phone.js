// The number the emergency tile dials (docs/DECISIONS.md ADR-010).
// Priority: what the family set on this phone in Settings > the deployment default in config.json > nothing.
// The default is a data file, not a constant in the code, so it can be changed without touching the app, and the
// tile never has to guess. Nothing in this module talks to the network except loading that one local file.
const STORED = 'cbm_cg_phone';        // her choice on this phone
const CONFIG_CACHE = 'cbm_cfg_phone'; // last good value from config.json, so the tile works offline

/** Digits with at most one leading +. An Egyptian mobile written locally (01xxxxxxxxx) becomes +201xxxxxxxxx,
 *  so the number still dials when she is on a foreign network. Anything unparseable comes back empty. */
export function normalizePhone(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  let v = s.replace(/[^\d+]/g, '');
  if (v.startsWith('00')) v = '+' + v.slice(2);
  if (!v.startsWith('+')) {
    const d = v.replace(/\D/g, '');
    if (d.length === 11 && d.startsWith('01')) return '+20' + d.slice(1);
    return d.length >= 5 ? d : '';        // shorter than a real number: not something to dial
  }
  const digits = v.slice(1).replace(/\D/g, '');
  return digits.length >= 5 ? '+' + digits : '';
}

/** How the number reads on screen: +20 10 9385 1893 for an Egyptian mobile, otherwise exactly what it dials.
 *  A bare string of digits next to Arabic text gets reordered by the bidi algorithm, so the tile shows this
 *  inside an LTR span (app.js callTile). */
export function displayPhone(raw) {
  const p = normalizePhone(raw);
  const m = /^\+20(1\d)(\d{4})(\d{4})$/.exec(p);
  return m ? `+20 ${m[1]} ${m[2]} ${m[3]}` : p;
}

/** A tel: URI, or '' when there is no usable number: never a link that opens an empty dialer. */
export const telHref = phone => { const p = normalizePhone(phone); return p ? `tel:${p}` : ''; };

/** Which number wins: an explicit choice on this phone, otherwise the shipped default. */
export const resolvePhone = (stored, fallback) => normalizePhone(stored) || normalizePhone(fallback);

let configPhone = '';   // in memory after loadCaregiverPhone()

export const defaultPhone = () => configPhone;

/** The number to dial right now (sync, so the home screen can draw without waiting). */
export function loadCaregiverPhone() {
  let stored = '';
  try { stored = localStorage.getItem(STORED) || ''; } catch { /* private mode */ }
  if (!configPhone) { try { configPhone = localStorage.getItem(CONFIG_CACHE) || ''; } catch { /* ignore */ } }
  return resolvePhone(stored, configPhone);
}

/** Reads config.json once at startup. A failure leaves the last cached value (or nothing) rather than a wrong number. */
export async function loadConfigPhone() {
  try {
    const r = await fetch('./config.json', { cache: 'no-store' });
    if (!r.ok) return loadCaregiverPhone();
    const cfg = await r.json();
    const p = normalizePhone(cfg?.caregiver_phone);
    if (p) {
      configPhone = p;
      try { localStorage.setItem(CONFIG_CACHE, p); } catch { /* ignore */ }
    }
  } catch { /* offline first run: no default until config.json is cached by the service worker */ }
  return loadCaregiverPhone();
}

/** Save her choice. Empty (or the same as the default) means "use the default". */
export function saveCaregiverPhone(raw) {
  const p = normalizePhone(raw);
  try {
    if (!p || p === normalizePhone(configPhone)) localStorage.removeItem(STORED);
    else localStorage.setItem(STORED, p);
  } catch { /* private mode: the default still dials */ }
  return loadCaregiverPhone();
}

export function resetCaregiverPhone() {
  try { localStorage.removeItem(STORED); } catch { /* ignore */ }
  return loadCaregiverPhone();
}
