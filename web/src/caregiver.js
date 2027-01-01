// Caregiver screens (same PWA, shown when the server says role == CAREGIVER). Online-only by design: approvals need fresh server state.
import { T } from './i18n.js';
import { btn, h, tile, toast } from './dom.js';
import { all } from './db.js';
import { rejectedScreen } from './rejected.js';
import { diagnosticsScreen } from './diagnostics.js';
import { readingsScreen } from './readings.js';
import { drugSuggester, alternativesScreen } from './drugs.js';
import { DAY_KEYS, toggleDay } from './ui-logic.js';
import { lineChart, series } from './chart.js';
import { chip } from './dom.js';
import { api, postEvent } from './api.js';
import { uuid } from './db.js';
import { validTime } from './util.js';


export function caregiverApp({ show, home, setup }) {
  const fail = e => show(h('h1', { textContent: T.loadFail }), h('p', { textContent: String(e.message || e) }), btn(T.back, menu));

  async function menu() {
    let n = null, signoff = true, offline = false;
    try { n = (await api('/v1/alerts/unacknowledged')).length; signoff = (await api('/v1/me')).clinician_signoff; } catch { offline = true; }
    const rej = (await all('rejected').catch(() => [])).length;
    show(h('h1', { textContent: T.appName }),
      // "no alerts" and "cannot reach the server" must not look the same
      offline ? h('p', { className: 'warn', textContent: T.loadFail }) : '',
      signoff ? '' : h('p', { className: 'warn', textContent: T.signoffWarn }),
      h('div', { className: 'tiles' },
        tile('bell', T.alerts, alerts, n ? 'danger wide' : 'wide', n ? String(n) : ''),
        tile('pill', T.medsAndSchedules, meds), tile('file', T.doctorSummary, () => summary()),
        tile('pulse', T.readings, () => readingsScreen({ show, back: menu }), 'wide'),
        rej ? tile('alert', T.rejectedTitle, () => rejectedScreen({ show, back: menu }), 'wide', String(rej)) : ''),
      h('button', { className: 'link', textContent: T.diag, onclick: () => diagnosticsScreen({ show, back: menu }) }),
      h('button', { className: 'link', textContent: T.setup, onclick: setup }));
  }

  /** The caregiver gave (or saw) a dose the app already wrote off: record it instead of leaving a false MISSED. */
  async function markTaken(a) {
    try {
      const since = new Date(Date.now() - 7 * 864e5).toISOString();
      const logs = await api(`/v1/dose-logs?since_utc=${encodeURIComponent(since)}`);
      const row = logs.find(l => l.dose_log_id === a.reference_id);
      if (!row) { toast(T.loadFail); return; }
      const r = await postEvent('dose_log', { id: uuid(), schedule_id: row.schedule_id, medication_id: row.medication_id,
        scheduled_datetime_utc: row.scheduled_datetime_utc, action_datetime_utc: new Date().toISOString(),
        status: 'TAKEN', logged_via: 'CAREGIVER_REMOTE' });
      toast(String(r).startsWith('applied') ? T.savedOk : T.loadFail); alerts();
    } catch { toast(T.loadFail); }
  }

  async function alerts() {
    try {
      const list = await api('/v1/alerts/unacknowledged');
      show(h('h1', { textContent: T.alerts }), ...(list.length ? list.map(a => h('div', { className: 'card' },
        h('h2', { textContent: a.title_ar, className: a.severity === 'CRITICAL' ? 'warn' : '' }), h('p', { textContent: a.body_ar }),
        h('p', { textContent: new Date(a.triggered_at_utc).toLocaleString('ar-EG') }),
        h('div', { className: 'row' },
          /^(CRITICAL|WARNING)_(BP|GLUCOSE)$/.test(a.alert_type || '') ? btn(T.showReading, () => readingsScreen({ show, back: alerts }), 'small ghost') : '',
          /^(MISSED|SKIPPED)_DOSE$/.test(a.alert_type || '') ? btn(T.cgMarkTaken, () => markTaken(a), 'green small') : '', 
          btn(T.ack, async () => { await api(`/v1/alerts/${a.alert_id}/ack`, { method: 'POST' }); alerts(); }, 'green small')))) : [h('p', { textContent: T.noAlerts })]),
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
            btn(T.editSchedule, () => editSchedule(s), 'small'),
            btn(s.is_enabled ? T.disable : T.enable, async () => {
              await postEvent('schedule', { id: s.schedule_id, medication_id: s.medication_id, scheduled_time_local: s.scheduled_time_local,
                days_of_week: s.days_of_week, grace_period_minutes: s.grace_period_minutes, is_enabled: s.is_enabled ? 0 : 1 }); meds();
            }, 'small'))));
        if (m.generic_ingredient) card.append(btn(T.altBtn, () => alternativesScreen({ show, back: meds, med: m }), 'small ghost'));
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
    let chosen = null;
    const srv = h('div', { className: 'sugg' });
    const suggest = drugSuggester(srv, r => { chosen = r; name.value = r.name_en; });
    name.oninput = () => { chosen = null; suggest(name.value); };
    show(h('h1', { textContent: T.newMed }), name, srv, str, how, stock, btn(T.save, async () => {
      if (!name.value.trim() || !str.value.trim()) return;
      const id = uuid();
      await postEvent('medication', { id, name_en: name.value.trim(), name_ar: name.value.trim(), strength: str.value.trim(),
        instructions_ar: how.value.trim() || '—', current_stock: Number(stock.value) || 30, is_active: 1,
        generic_ingredient: chosen?.scientific_name || null });
      meds();
    }, 'green'), btn(T.back, meds));
  }

  function editSchedule(sch) {
    let days = sch.days_of_week || DAY_KEYS.join(',');
    const time = h('input', { type: 'time', value: sch.scheduled_time_local });
    const grace = h('input', { type: 'number', min: '0', max: '240', value: String(sch.grace_period_minutes ?? 30) });
    const chips = h('div', { className: 'row' });
    const draw = () => chips.replaceChildren(...DAY_KEYS.map((d, i) => chip(T.dayNames[i], days.split(',').includes(d), () => { days = toggleDay(days, d); draw(); })));
    draw();
    show(h('h1', { textContent: T.editSchedule }), time, h('label', { textContent: T.graceMin }), grace, h('h2', { textContent: T.days }), chips,
      btn(T.save, async () => {
        if (!validTime(time.value)) return;
        const g = Math.min(240, Math.max(0, Number(grace.value) || 0));
        await postEvent('schedule', { id: sch.schedule_id, medication_id: sch.medication_id, scheduled_time_local: time.value,
          days_of_week: days, grace_period_minutes: g, is_enabled: sch.is_enabled });
        toast(T.savedOk); meds();
      }, 'green'), btn(T.back, meds));
  }

  let thr;
  async function thresholdsCached() {
    if (thr) return thr;
    try { thr = await api('/v1/thresholds'); } catch { thr = null; }
    return thr;
  }

  function partBars(byPart) {
    const wrap = h('div', { className: 'bars' });
    for (const k of ['morning', 'afternoon', 'evening', 'night']) {
      const v = byPart?.[k]?.pct;
      wrap.append(h('div', { className: 'bar-row' }, h('span', { className: 'bar-label', textContent: T.parts[k] }),
        h('div', { className: 'bar-track' }, h('div', { className: 'bar-fill', style: `width:${v ?? 0}%` })),
        h('span', { className: 'bar-num', textContent: v == null ? '—' : `${v}%` }))); // number always shown: not colour-only
    }
    return wrap;
  }

  async function summary(days = 30) {
    try {
      const s = await api(`/v1/summary?days=${days}`);
      const t = await thresholdsCached(), now = new Date();
      const fmt = d => d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'numeric' });
      const rm = s.recent_measurements || [];
      const sys = series(rm.map(m => ({ ...m, metric_type: m.metric_type })), 'BLOOD_PRESSURE', 'primary_value', now, days);
      const dia = series(rm, 'BLOOD_PRESSURE', 'secondary_value', now, days);
      const glu = series(rm, 'BLOOD_GLUCOSE', 'primary_value', now, days);
      const bpRefs = t ? [{ v: t.blood_pressure.warning_high.systolic_gte }, { v: t.blood_pressure.critical_high.systolic_gte }] : [];
      const gRefs = t ? [{ v: t.glucose_mgdl.fasting.warning_high_gt }, { v: t.glucose_mgdl.critical_high_any_time_gt }] : [];
      const charts = h('section', {},
        h('h2', { textContent: `${T.bpChart} — ${T.daysN(days)}` }),
        sys.length ? lineChart({ series: [{ points: sys, cls: 'a', label: T.systolic2 }, { points: dia, cls: 'b', label: T.diastolic2 }], refLines: bpRefs, now, days, fmtDate: fmt }) : h('p', { textContent: T.noData }),
        h('h2', { textContent: `${T.sugarChart} — ${T.daysN(days)}` }),
        glu.length ? lineChart({ series: [{ points: glu, cls: 'a', label: T.sugar }], refLines: gRefs, now, days, fmtDate: fmt }) : h('p', { textContent: T.noData }),
        h('h2', { textContent: T.byPart }), partBars(s.adherence_by_part_of_day));
      const row = (a, b) => h('tr', {}, h('td', { textContent: a }), h('td', { textContent: b ?? '—' }));
      const medList = (title, arr) => h('section', {}, h('h2', { textContent: title }),
        h('ul', {}, ...(arr.length ? arr.map(m => h('li', { textContent: `${m.name_ar || m.name_en} ${m.strength} — ${m.instructions_ar}` })) : [h('li', { textContent: '—' })])));
      show(h('h1', { textContent: `${T.doctorSummary} (${T.daysN(days)})` }),
        h('div', { className: 'row range' }, ...[7, 14, 30].map(d => chip(T.daysN(d), d === days, () => summary(d)))),
        h('table', {}, row(T.adherence, s.adherence.pct == null ? null : `${s.adherence.pct}%`),
          row(`${T.avgBP}`, s.blood_pressure.count ? `${s.blood_pressure.avg_systolic}/${s.blood_pressure.avg_diastolic}` : null),
          row(`${T.avgSugar} (${T.fasting})`, s.glucose.fasting.avg), row(`${T.avgSugar} (${T.afterMeal}/${T.unknownCtx})`, s.glucose.other.avg),
          row(`${T.trend}: ${T.bp}`, T[s.trajectory.bp]), row(`${T.trend}: ${T.adherence}`, T[s.trajectory.adherence])),
        charts,
        medList(T.prescribed, s.medications.prescribed), medList(T.otc, s.medications.otc_self_added), medList(T.discontinued, s.medications.discontinued),
        h('p', { className: 'small-note', textContent: T.trajNote }),
        btn(T.print, () => window.print()), btn(T.back, menu));
    } catch (e) { fail(e); }
  }

  return { menu, alerts };
}
