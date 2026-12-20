import { T } from './i18n.js';
import { all, enqueue, uuid, writeAndQueue } from './db.js';
import { chime, speak } from './speech.js';
import { getMe } from './api.js';
import { caregiverApp } from './caregiver.js';
import { enablePush } from './push.js';
import { glucoseContextValid } from './util.js';
import { searchCatalog } from './catalog.js';
import { classifyBP, classifyGlucose } from './thresholds.js';
import { canLogDose, slotToUtcIso, takenToday } from './guard.js';
import { cfg, flushOutbox, pullDown } from './sync.js';

const root = document.getElementById('app');
let thresholds;

const h = (tag, props = {}, ...kids) => {
  const el = Object.assign(document.createElement(tag), props); // textContent only: never innerHTML
  kids.flat().forEach(k => el.append(k));
  return el;
};
const btn = (label, onclick, cls = '') => h('button', { className: `big ${cls}`, textContent: label, onclick });
const show = (...nodes) => root.replaceChildren(...nodes);
let role = localStorage.getItem('cbm_role') || 'PATIENT';
let screen = 'home';

async function loadThresholds() {
  try { thresholds = await (await fetch('./thresholds.default.json')).json(); }
  catch { thresholds = null; }
}

async function home() {
  screen = 'home';
  if (role === 'CAREGIVER') { screen = 'cg-menu'; return cg.menu(); }
  const rejected = (await all('rejected')).length;
  show(
    h('h1', { textContent: T.appName }),
    rejected ? h('p', { className: 'warn', textContent: T.rejectedNote }) : '',
    btn(T.dueNow, dueScreen, 'green'),
    btn(T.addMed, () => addMedScreen()),
    btn(T.logReading, readingScreen),
    btn(T.askAssistant, () => alert(T.comingSoon), 'disabled'),
    btn(T.emergency, emergencyScreen, 'red'),
    h('button', { className: 'link', textContent: T.setup, onclick: setupScreen }),
  );
}

async function dueScreen() {
  const [meds, scheds, logs] = await Promise.all([all('medications'), all('schedules'), all('dose_logs')]);
  const active = meds.filter(m => m.is_active && m.approval_status !== 'REJECTED');
  const cards = [];
  for (const m of active) {
    const mine = scheds.filter(s => s.medication_id === m.medication_id && s.is_enabled);
    const st = takenToday(logs, m.medication_id);
    const card = h('div', { className: 'card' },
      h('h2', { textContent: `${m.name_ar || m.name_en} — ${m.strength}` }),
      h('p', { textContent: m.instructions_ar }),
      m.approval_status === 'PENDING_CAREGIVER_REVIEW' ? h('p', { className: 'badge', textContent: T.pendingReview }) : '',
      h('p', { className: st.taken ? 'ok' : 'warn', textContent: st.taken ? T.alreadyTaken : T.notTakenYet }),
      h('button', { className: 'link', textContent: T.listen, onclick: () => speak(`${m.name_ar || m.name_en}. ${m.instructions_ar}. ${st.taken ? T.alreadyTaken : T.notTakenYet}`) }),
    );
    for (const s of mine) {
      const slot = slotToUtcIso(s.scheduled_time_local);
      const row = h('div', { className: 'row' }, h('span', { className: 'time', textContent: s.scheduled_time_local }));
      const guard = canLogDose(logs, s.schedule_id, slot);
      if (!guard.ok) row.append(h('span', { className: 'ok', textContent: T.alreadyTaken }));
      else {
        const log = status => async () => {
          chime();
          await writeAndQueue('dose_logs', { id: uuid(), schedule_id: s.schedule_id, medication_id: m.medication_id,
            scheduled_datetime_utc: slot, action_datetime_utc: new Date().toISOString(), status, logged_via: 'BIG_BUTTON' }, 'dose_log');
          flushOutbox(); dueScreen();
        };
        row.append(btn(T.taken, log('TAKEN'), 'green small'), btn(T.skip, log('SKIPPED'), 'red small'));
      }
      card.append(row);
    }
    cards.push(card);
  }
  show(h('h1', { textContent: T.dueNow }), ...(cards.length ? cards : [h('p', { textContent: T.noMeds })]), btn(T.back, home));
}

function numberField(label, id) {
  return h('label', {}, label, h('input', { id, type: 'number', inputMode: 'numeric', pattern: '[0-9]*' }));
}

function readingScreen() {
  const kind = h('select', { id: 'kind' }, h('option', { value: 'BP', textContent: T.bp }), h('option', { value: 'G', textContent: T.sugar }));
  const ctx = h('select', { id: 'ctx' }, h('option', { value: '', textContent: T.chooseContext }), h('option', { value: 'FASTING', textContent: T.fasting }),
    h('option', { value: 'AFTER_MEAL_2H', textContent: T.afterMeal }), h('option', { value: 'UNKNOWN', textContent: T.unknownCtx }));
  const msg = h('p', { className: 'msg' });
  const save = async () => {
    if (!thresholds) { msg.textContent = T.offline; return; }
    const v = id => Number(document.getElementById(id).value);
    const isBP = kind.value === 'BP';
    if (!isBP && !glucoseContextValid(ctx.value)) { msg.textContent = T.chooseContext; return; } // SAFETY.md 2.1
    const sev = isBP ? classifyBP(v('sys'), v('dia'), thresholds) : classifyGlucose(v('glu'), ctx.value, thresholds);
    if (sev === 'INVALID') { msg.textContent = T.invalidReading; return; } // never auto-log implausible values
    await writeAndQueue('measurements', isBP
      ? { id: uuid(), metric_type: 'BLOOD_PRESSURE', primary_value: v('sys'), secondary_value: v('dia'), pulse_bpm: v('pulse') || null,
          unit: 'mmHg', capture_method: 'MANUAL', measured_at_utc: new Date().toISOString() }
      : { id: uuid(), metric_type: 'BLOOD_GLUCOSE', primary_value: v('glu'), unit: 'mg/dL', meal_context: ctx.value,
          capture_method: 'MANUAL', measured_at_utc: new Date().toISOString() }, 'health_measurement');
    msg.textContent = T.sev[sev] || '';
    msg.className = `msg ${sev}`;
    flushOutbox();
  };
  const bpBox = h('div', {}, numberField(T.systolic, 'sys'), numberField(T.diastolic, 'dia'), numberField(T.pulse, 'pulse'));
  const gBox = h('div', { hidden: true }, numberField(T.glucose, 'glu'), ctx);
  kind.onchange = () => { bpBox.hidden = kind.value !== 'BP'; gBox.hidden = kind.value === 'BP'; };
  show(h('h1', { textContent: T.logReading }), kind, bpBox, gBox, btn(T.save, save, 'green'), msg, btn(T.back, home));
}

let catalogItems;
async function loadCatalog() {
  if (catalogItems) return catalogItems;
  try { catalogItems = (await (await fetch('./drug_catalog.json')).json()).items || []; } catch { catalogItems = []; }
  return catalogItems;
}

async function addMedScreen() {
  // Catalog suggestions appear only if drug_catalog.json has verified items (ships empty). Free text always works.
  const items = await loadCatalog();
  let chosen = null;
  const name = h('input', { id: 'mname', placeholder: 'اسم الدوا / الفيتامين', autocomplete: 'off' });
  const strength = h('input', { id: 'mstr', placeholder: 'التركيز (مثال: 5000 IU)' });
  const how = h('input', { id: 'mhow', placeholder: 'طريقة الاستخدام' });
  const sugg = h('div', { className: 'sugg' });
  name.oninput = () => {
    chosen = null;
    sugg.replaceChildren(...searchCatalog(items, name.value).map(it => btn(`${it.brand_ar || it.brand_en} — ${it.generic}`, () => {
      chosen = it; name.value = it.brand_ar || it.brand_en; strength.value = (it.strengths || [])[0] || strength.value; sugg.replaceChildren();
    }, 'small')));
  };
  const save = async () => {
    if (!name.value.trim() || !strength.value.trim()) return;
    const id = uuid();
    await writeAndQueue('medications', { id, medication_id: id, name_en: chosen?.brand_en || name.value.trim(), name_ar: name.value.trim(),
      strength: strength.value.trim(), instructions_ar: how.value.trim() || '—', is_active: 1,
      generic_ingredient: chosen?.generic || null, interaction_tags: chosen?.tags || [],
      approval_status: 'PENDING_CAREGIVER_REVIEW', source_type: 'OTC_SELF_ADDED' }, 'medication');
    flushOutbox(); home();
  };
  show(h('h1', { textContent: T.addMed }), name, sugg, strength, how, btn(T.save, save, 'green'), btn(T.back, home));
}

function emergencyScreen() {
  const phone = localStorage.getItem('cbm_son_phone') || '';
  const sos = async () => { await enqueue('sos', { id: uuid() }); flushOutbox(); alert(T.sosSent); };
  show(h('h1', { textContent: T.emergency }),
    phone ? h('a', { className: 'big red', href: `tel:${phone}`, textContent: T.callSon, onclick: sos }) : h('p', { textContent: T.setup }),
    btn(T.sendAlert, sos, 'red'), btn(T.back, home));
}

function setupScreen() {
  const url = h('input', { value: cfg.url, placeholder: 'https://…' });
  const tok = h('input', { value: cfg.token, type: 'password' });
  const phone = h('input', { value: localStorage.getItem('cbm_son_phone') || '', type: 'tel', placeholder: '+20…' });
  show(h('h1', { textContent: T.setup }), h('label', {}, T.serverUrl, url), h('label', {}, T.token, tok), h('label', {}, T.callSon, phone),
    btn(T.save, async () => { cfg.set(url.value.trim(), tok.value.trim()); localStorage.setItem('cbm_son_phone', phone.value.trim());
      await detectRole(); await pullDown(); home(); }, 'green'),
    role === 'PATIENT' ? btn(T.enablePush, async () => { try { alert((await enablePush()) === 'OK' ? T.pushOk : T.pushFail); } catch { alert(T.pushFail); } }) : '',
    btn(T.back, home));
}

const cg = caregiverApp({ show, home, setup: setupScreen });

async function detectRole() {
  try { role = (await getMe()).role; localStorage.setItem('cbm_role', role); } catch { /* offline: keep cached role */ }
}

addEventListener('online', () => { flushOutbox(); pullDown(); });
// While the app is open: refresh data and (caregiver) the alert badge. Also acts as the patient heartbeat for the stale-device alert.
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  flushOutbox(); pullDown();
  if (role === 'CAREGIVER' && screen === 'cg-menu') cg.menu();
}, 60000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
await loadThresholds();
await detectRole();
home();
flushOutbox(); pullDown();
