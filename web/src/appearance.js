// "المظهر" screen: theme, accent colour, text size, mother's name. Applies live and saves per device.
import { T } from './i18n.js';
import { h, btn, chip } from './dom.js';
import { ACCENTS, CG_WORDS, SIZES, THEMES, applyTheme, loadSettings, normalizeSettings, saveSettings } from './theme.js';
import { setGreetingEnabled } from './greeting.js';

export function appearanceScreen({ show, back }) {
  let s = loadSettings();
  const set = patch => { s = normalizeSettings({ ...s, ...patch }); saveSettings(s); applyTheme(s); render(); };
  // Off is permanent and instant: the line goes, the service worker stops showing a pushed one, and the server
  // is told through the outbox so it stops sending. No confirmation step, because that is what she asked for.
  const setGreet = v => { set({ greet: v }); setGreetingEnabled(v === 'on'); };
  function render() {
    const name = h('input', { value: s.name, maxLength: 20, onchange: e => set({ name: e.target.value }) });
    show(
      h('div', { className: 'header' }, h('h1', { textContent: T.appearance })),
      h('div', { className: 'card' }, h('h2', { textContent: T.theme }),
        h('div', { className: 'chips' }, ...Object.entries(THEMES).map(([k, t]) => chip(t.name_ar, s.theme === k, () => set({ theme: k }))))),
      h('div', { className: 'card' }, h('h2', { textContent: T.accent }),
        h('div', { className: 'chips' }, ...ACCENTS.map(a => {
          const c = chip(a.name_ar, s.accent === a.id, () => set({ accent: a.id })); c.classList.add('swatch');
          const dot = h('i'); dot.style.background = THEMES[s.theme].dark ? a.dark : a.light; c.prepend(dot); return c;
        }))),
      h('div', { className: 'card' }, h('h2', { textContent: T.textSize }),
        h('div', { className: 'chips' }, ...Object.entries(SIZES).map(([k, z]) => chip(z.name_ar, s.size === k, () => set({ size: k })))),
        h('p', { className: 'muted', textContent: T.previewText })),
      h('div', { className: 'card' }, h('label', {}, T.momName, name)),
      h('div', { className: 'card' }, h('h2', { textContent: T.greetTitle }),
        h('p', { className: 'muted', textContent: T.greetNote }),
        h('div', { className: 'chips' }, chip(T.greetYes, s.greet === 'on', () => setGreet('on')),
          chip(T.greetNo, s.greet === 'off', () => setGreet('off')))),
      h('div', { className: 'card' }, h('h2', { textContent: T.cgWho }),
        h('div', { className: 'chips' }, ...CG_WORDS.map(w => chip(w, s.cg === w, () => set({ cg: w }))))),
      btn(T.back, back),
    );
  }
  render();
}
