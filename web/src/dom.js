// Tiny DOM helpers shared by all screens. textContent only: never innerHTML with user data.
import { T } from './i18n.js';
import { icon } from './icons.js';

export const h = (tag, props = {}, ...kids) => {
  const el = Object.assign(document.createElement(tag), props);
  kids.flat().forEach(k => el.append(k));
  return el;
};
/** Big accessible button. Modifiers: green (success), red (danger), small, ghost, disabled. Back buttons are ghost automatically. */
export const btn = (label, onclick, cls = '') => h('button', { className: `big ${label === T.back ? 'ghost' : ''} ${cls}`.trim(), textContent: label, onclick });
/** Square-ish tile with icon + label (home grid). */
export const tile = (iconName, label, onclick, cls = '', sub = '') => {
  const b = h('button', { className: `tile ${cls}`.trim(), onclick }, icon(iconName, 40), h('span', { className: 'tile-label', textContent: label }));
  if (sub) b.append(h('span', { className: 'tile-sub', textContent: sub }));
  return b;
};
/** Toggle chip for settings (aria-pressed shows the selected one). */
export const chip = (label, pressed, onclick, style = {}) => {
  const b = h('button', { className: 'chip', textContent: label, onclick });
  b.setAttribute('aria-pressed', String(!!pressed));
  Object.assign(b.style, style);
  return b;
};
/** Non-blocking confirmation (role=status so screen readers announce it). Auto-hides; never the only signal for critical things. */
export const toast = (text, ms = 2600) => {
  let box = document.getElementById('toast');
  if (!box) { box = h('div', { id: 'toast', className: 'toast' }); box.setAttribute('role', 'status'); box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  box.textContent = text; box.classList.add('show');
  clearTimeout(toast._t); toast._t = setTimeout(() => box.classList.remove('show'), ms);
};
