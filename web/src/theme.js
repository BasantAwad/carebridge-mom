// Customisable look: theme x accent x text size. All colour pairs are WCAG-AAA (>= 7:1) and ENFORCED by tests/theme.test.js.
// Per-device preference only (localStorage 'cbm_ui'); never sent to the server.

export const THEMES = {
  navy:  { name_ar: 'كحلي',  bg: '#f7f3ec', card: '#ffffff', text: '#12203c', muted: '#454f68', line: '#ded7c9', ok: '#0b5c34', warn: '#714411', danger: '#a8001c', onStatus: '#ffffff', dark: false },
  light: { name_ar: 'فاتح',  bg: '#f4f7f4', card: '#ffffff', text: '#14211a', muted: '#3d4a43', line: '#c9d3cc', ok: '#095c34', warn: '#6b4100', danger: '#a8001c', onStatus: '#ffffff', dark: false },
  warm:  { name_ar: 'دافي',  bg: '#fff6e5', card: '#fffdf8', text: '#2b1d0e', muted: '#54402a', line: '#e6d3b3', ok: '#095c34', warn: '#6b4100', danger: '#a8001c', onStatus: '#ffffff', dark: false },
  dark:  { name_ar: 'داكن',  bg: '#0f1512', card: '#1a231e', text: '#eef3ef', muted: '#c3cfc7', line: '#33423a', ok: '#7fd6a3', warn: '#ffcf70', danger: '#ff9aa8', onStatus: '#0f1512', dark: true },
};

// `light`: background for white text (light themes). `dark`: light tone for near-black text (dark theme).
export const ACCENTS = [
  { id: 'navy',   name_ar: 'كحلي',   light: '#1b2e58', dark: '#a8c4ff' },
  { id: 'green',  name_ar: 'أخضر',   light: '#095c34', dark: '#7fd6a3' },
  { id: 'blue',   name_ar: 'أزرق',   light: '#194c9a', dark: '#9cc2ff' },
  { id: 'purple', name_ar: 'بنفسجي', light: '#5b2a86', dark: '#d2b3f5' },
  { id: 'teal',   name_ar: 'تركواز', light: '#00585c', dark: '#6fd9dd' },
  { id: 'rose',   name_ar: 'وردي',   light: '#9a163c', dark: '#ffadc4' },
  { id: 'brown',  name_ar: 'بني',    light: '#7a3e00', dark: '#ffc78f' },
];

export const SIZES = { normal: { px: 20, name_ar: 'عادي' }, large: { px: 24, name_ar: 'كبير' }, xlarge: { px: 28, name_ar: 'كبير جدًا' } };
// `greet`: the morning line on/off. Per device like the rest, and mirrored to the server so the push stops too.
export const DEFAULTS = { theme: 'navy', accent: 'navy', size: 'normal', name: 'ماما', cg: 'بنتي', greet: 'on' };

// Bumped when the default look changes, so a phone that never picked a look follows it once.
export const SETTINGS_VERSION = 2;
const LEGACY_DEFAULTS = { theme: 'light', accent: 'green' };
export const CG_WORDS = ['بنتي', 'ابني'];   // what the app calls the caregiver (emergency button, alerts)

// ---- colour maths (WCAG 2.x) ----
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export const luminance = h => { const [r, g, b] = rgb(h).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
export const mix = (a, b, t) => '#' + rgb(a).map((v, i) => Math.round(v * (1 - t) + rgb(b)[i] * t).toString(16).padStart(2, '0')).join('');

/** Validate untrusted stored settings -> always a safe, complete object. */
export function normalizeSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const name = typeof r.name === 'string' ? r.name.trim().slice(0, 20) : '';
  return {
    theme: r.theme in THEMES ? r.theme : DEFAULTS.theme,
    accent: ACCENTS.some(a => a.id === r.accent) ? r.accent : DEFAULTS.accent,
    size: r.size in SIZES ? r.size : DEFAULTS.size,
    name: name || DEFAULTS.name,
    cg: CG_WORDS.includes(r.cg) ? r.cg : DEFAULTS.cg,
    greet: r.greet === 'off' ? 'off' : DEFAULTS.greet,
  };
}

/** Pure: settings -> CSS custom properties. */
export function cssVars(settings) {
  const s = normalizeSettings(settings), t = THEMES[s.theme], a = ACCENTS.find(x => x.id === s.accent);
  const accent = t.dark ? a.dark : a.light;
  return {
    '--bg': t.bg, '--card': t.card, '--text': t.text, '--muted': t.muted, '--line': t.line,
    '--ok': t.ok, '--warn': t.warn, '--danger': t.danger, '--on-status': t.onStatus,
    '--accent': accent, '--on-accent': t.dark ? '#0f1512' : '#ffffff',
    '--accent-soft': mix(t.card, accent, 0.08),
    '--shadow': t.dark ? '0 6px 18px rgba(0,0,0,.45)' : `0 6px 18px ${'rgba(' + rgb(t.text).join(',') + ',.12)'}`,
    '--fs': `${SIZES[s.size].px}px`,
  };
}

export function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem('cbm_ui'));
    const r = raw && typeof raw === 'object' ? raw : {};
    if (!r.v) {
      // Written before the navy palette existed. Only a phone still on the old defaults follows the new one.
      const untouched = (r.theme ?? LEGACY_DEFAULTS.theme) === LEGACY_DEFAULTS.theme
        && (r.accent ?? LEGACY_DEFAULTS.accent) === LEGACY_DEFAULTS.accent;
      const next = normalizeSettings(untouched ? { ...r, theme: DEFAULTS.theme, accent: DEFAULTS.accent } : r);
      saveSettings(next);
      return next;
    }
    return normalizeSettings(r);
  } catch { return { ...DEFAULTS }; }
}
export function saveSettings(s) {
  try { localStorage.setItem('cbm_ui', JSON.stringify({ ...normalizeSettings(s), v: SETTINGS_VERSION })); } catch { /* private mode: ignore */ }
}

export function applyTheme(settings) {
  const vars = cssVars(settings);
  for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', vars['--accent']);
  document.documentElement.dataset.theme = normalizeSettings(settings).theme;
}
