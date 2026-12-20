// Caregiver screens (same PWA, shown when the server says role == CAREGIVER). Online-only by design: approvals need fresh server state.
import { T } from './i18n.js';
import { api, postEvent } from './api.js';
import { uuid } from './db.js';
import { validTime } from './util.js';

const h = (tag, props = {}, ...kids) => { const el = Object.assign(document.createElement(tag), props); kids.flat().forEach(k => el.append(k)); return el; };
const btn = (label, onclick, cls = '') => h('button', { className: `big ${cls}`, textContent: label, onclick });

export function caregiverApp({ show, home, setup }) {
  const fail = e => show(h('h1', { textContent: T.loadFail }), h('p', { textContent: String(e.message || e) }), btn(T.back, menu));

  async function menu() {
    let n = 0, signoff = true;
    try { n = (await api('/v1/alerts/unacknowledged')).length; signoff = (await api('/v1/me')).clinician_signoff; } catch { /* shown on entry */ }
    show(h('h1', { textContent: T.appName }),
      signoff ? '' : h('p', { className: 'warn', textContent: T.signoffWarn }),
      btn(`${T.alerts}${n ? ` (${n})` : ''}`, alerts, n ? 'red' : ''), btn(T.medsAndSchedules, meds),
      btn(T.doctorSummary, summary), h('button', { className: 'link', textContent: T.setup, onclick: setup }));
  }

  async function alerts() {
    try {
      const list = await api('/v1/alerts/unacknowledged');
      show(h('h1', { textContent: T.alerts }), ...(list.length ? list.map(a => h('div', { className: 'card' },
        h('h2', { textContent: a.title_ar, className: a.severity === 'CRITICAL' ? 'warn' : '' }), h('p', { textContent: a.body_ar }),
        h('p', { textContent: new Date(a.triggered_at_utc).toLocaleString('ar-EG') }),
        btn(T.ack, async () => { await api(`/v1/alerts/${a.alert_id}/ack`, { method: 'POST' }); alerts(); }, 'green small'))) : [h('p', { textContent: T.noAlerts })]),
        btn(T.back, menu));
    } catch (e) { fail(e); }
  }

  async function meds() {
    try {
      const [ms, ss] = await Promise.all([api('/v1/medications'), api('/v1/schedules')]);
      const cards = ms.map(m => {
        const mine = ss.filter(s => s.medication_id === m.medication_id);
        const time = h('input', { type: 'time', value: '08:00' });
        const card = h('div', { className: 'card' }, h('h2', { textContent: `${m.name_ar || m.name_en} — ${m.strength}` }),
          h('p', { textContent: `${m.instructions_ar} · ${T.stock}: ${m.current_stock ?? '-'}` }),
          ...mine.map(s => h('div', { className: 'row' }, h('span', { className: 'time', textContent: `${s.scheduled_time_local}${s.is_enabled ? '' : ` (${T.disabledLabel})`}` }),
            btn(s.is_enabled ? T.disable : T.enable, async () => {
              await postEvent('schedule', { id: s.schedule_id, medication_id: s.medication_id, scheduled_time_local: s.scheduled_time_local,
                days_of_week: s.days_of_week, grace_period_minutes: s.grace_period_minutes, is_enabled: s.is_enabled ? 0 : 1 }); meds();
            }, 'small'))));
        if (m.approval_status === 'PENDING_CAREGIVER_REVIEW') {
          card.append(h('p', { className: 'badge', textContent: T.pendingReview }), h('div', { className: 'row' },
            btn(T.approve, async () => { await api(`/v1/medications/${m.medication_id}/review?decision=APPROVED`, { method: 'POST' }); meds(); }, 'green small'),
            btn(T.reject, async () => { await api(`/v1/medications/${m.medication_id}/review?decision=REJECTED`, { method: 'POST' }); meds(); }, 'red small')));
        }
        if (m.approval_status === 'APPROVED') card.append(h('div', { className: 'row' }, time, btn(T.addSchedule, async () => {
          if (!validTime(time.value)) return;
          await postEvent('schedule', { id: uuid(), medication_id: m.medication_id, scheduled_time_local: time.value }); meds();
        }, 'small')));
        return card;
      });
      show(h('h1', { textContent: T.medsAndSchedules }), ...cards, btn(T.newMed, newMed, 'green'), btn(T.back, menu));
    } catch (e) { fail(e); }
  }

  function newMed() {
    const f = (id, ph, type = 'text') => h('input', { id, placeholder: ph, type });
    const name = f('n', 'الاسم'), str = f('s', 'التركيز'), how = f('i', 'طريقة الاستخدام'), stock = f('k', T.stock, 'number');
    show(h('h1', { textContent: T.newMed }), name, str, how, stock, btn(T.save, async () => {
      if (!name.value.trim() || !str.value.trim()) return;
      const id = uuid();
      await postEvent('medication', { id, name_en: name.value.trim(), name_ar: name.value.trim(), strength: str.value.trim(),
        instructions_ar: how.value.trim() || '—', current_stock: Number(stock.value) || 30, is_active: 1 });
      meds();
    }, 'green'), btn(T.back, meds));
  }

  async function summary() {
    try {
      const s = await api('/v1/summary?days=30');
      const row = (a, b) => h('tr', {}, h('td', { textContent: a }), h('td', { textContent: b ?? '—' }));
      const medList = (title, arr) => h('section', {}, h('h2', { textContent: title }),
        h('ul', {}, ...(arr.length ? arr.map(m => h('li', { textContent: `${m.name_ar || m.name_en} ${m.strength} — ${m.instructions_ar}` })) : [h('li', { textContent: '—' })])));
      show(h('h1', { textContent: `${T.doctorSummary} (${T.last30})` }),
        h('table', {}, row(T.adherence, s.adherence.pct == null ? null : `${s.adherence.pct}%`),
          row(`${T.avgBP}`, s.blood_pressure.count ? `${s.blood_pressure.avg_systolic}/${s.blood_pressure.avg_diastolic}` : null),
          row(`${T.avgSugar} (${T.fasting})`, s.glucose.fasting.avg), row(`${T.avgSugar} (${T.afterMeal}/${T.unknownCtx})`, s.glucose.other.avg),
          row(`${T.trend}: ${T.bp}`, T[s.trajectory.bp]), row(`${T.trend}: ${T.adherence}`, T[s.trajectory.adherence])),
        medList(T.prescribed, s.medications.prescribed), medList(T.otc, s.medications.otc_self_added), medList(T.discontinued, s.medications.discontinued),
        h('p', { className: 'small-note', textContent: s.trajectory.note }),
        btn(T.print, () => window.print()), btn(T.back, menu));
    } catch (e) { fail(e); }
  }

  return { menu, alerts };
}
