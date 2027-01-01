// Online medicine lookup client (server-side dataset; see backend/app/drugsearch.py). A typing AID only: failures are silent
// because free-text entry always works, and nothing here feeds alerts, doses, schedules or interaction checks.
import { api } from './api.js';
import { T } from './i18n.js';
import { btn, h } from './dom.js';

export const searchUrl = (q, limit = 6) => `/v1/drugs/search?q=${encodeURIComponent(String(q).trim())}&limit=${limit}`;
export const altUrl = (sci, name) => `/v1/drugs/alternatives?scientific_name=${encodeURIComponent(sci)}&exclude=${encodeURIComponent(name || '')}`;

/** Returns update(text). Renders tappable suggestions into `box`; ignores out-of-order responses; debounced. */
export function drugSuggester(box, onPick, delay = 350) {
  let timer, seq = 0;
  return text => {
    clearTimeout(timer); const mine = ++seq;
    if (String(text).trim().length < 2) { box.replaceChildren(); return; }
    timer = setTimeout(async () => {
      try {
        const { results } = await api(searchUrl(text));
        if (mine !== seq) return;
        box.replaceChildren(...(results.length ? [h('p', { className: 'muted', textContent: T.drugHint })] : []),
          ...results.map(r => btn(`${r.name_en} — ${r.scientific_name || '?'}`, () => { box.replaceChildren(); onPick(r); }, 'small ghost')));
      } catch { if (mine === seq) box.replaceChildren(); } // offline / lookup unavailable: stay silent
    }, delay);
  };
}

/** Caregiver screen: other trade names with the same ingredient (and same strength when known). Never a substitution advice. */
export async function alternativesScreen({ show, back, med }) {
  let body;
  try {
    const { results } = await api(altUrl(med.generic_ingredient, med.name_en));
    body = results.length ? results.map(r => h('div', { className: 'card' }, h('h2', { textContent: r.name_en }), h('p', { textContent: `${r.manufacturer || ''}` })))
      : [h('p', { textContent: T.noData })];
  } catch { body = [h('p', { className: 'warn', textContent: T.drugUnavailable })]; }
  show(h('h1', { textContent: T.altTitle }), h('p', { textContent: `${med.name_en} — ${med.generic_ingredient}` }), h('p', { className: 'warn', textContent: T.altWarn }), ...body, btn(T.back, back));
}
