// Shared screen: events the server refused. Shown to patient and caregiver; clearing only deletes the local copy.
import { T } from './i18n.js';
import { btn, h, toast } from './dom.js';
import { all, del } from './db.js';
import { rejectReasonAr } from './ui-logic.js';

const ENTITY_AR = { health_measurement: 'قياس', dose_log: 'جرعة', medication: 'دواء', schedule: 'ميعاد', sos: 'استغاثة' };

export async function rejectedScreen({ show, back }) {
  const items = await all('rejected');
  const cards = items.map(it => h('div', { className: 'card' },
    h('h2', { textContent: ENTITY_AR[it.entity] || '—' }), h('p', { className: 'warn', textContent: rejectReasonAr(it.reason) }),
    btn(T.clear, async () => { await del('rejected', it.id); toast(T.savedOk); rejectedScreen({ show, back }); }, 'small')));
  show(h('h1', { textContent: T.rejectedTitle }), ...(cards.length ? cards : [h('p', { textContent: T.noRejected })]), btn(T.back, back));
}
