import { T } from './i18n.js';
import { btn, h, tile, toast } from './dom.js';
import { icon } from './icons.js';
import { applyTheme, loadSettings } from './theme.js';
import { TZ, greeting, localHour, nextDue, progress, sosDelivered, todaySlots } from './ui-logic.js';
import { appearanceScreen } from './appearance.js';
import { all, enqueue, uuid, writeAndQueue } from './db.js';
import { chime, speak } from './speech.js';
import { getMe } from './api.js';
import { caregiverApp } from './caregiver.js';
import { enablePush, askNotificationPermission, permissionState } from './push.js';
import { NOTIFY_SNOOZE_DAYS, dismissedKeys, dismissSlot, dueAlarm, shouldAskNotifications, slotKey } from './alarm-logic.js';
import { alarmOverlay, startAlarm, stopAlarm } from './alarm.js';
import { installAudioUnlock } from './audio.js';
import { glucoseContextValid } from './util.js';
import { missingFields, parseField } from './reading-input.js';
import { searchCatalog } from './catalog.js';
import { drugSuggester } from './drugs.js';
import { classifyBP, classifyGlucose } from './thresholds.js';
import { canLogDose, logWindowOpen, slotToUtcIso, takenToday } from './guard.js';
import { cfg, flushOutbox, pullDown } from './sync.js';
import { rejectedScreen } from './rejected.js';
import { fetchReadings, readingsTable } from './readings.js';
import { diagnosticsScreen } from './diagnostics.js';
import { greetingCard, loadGreetingBank } from './greeting.js';
import { defaultPhone, displayPhone, loadCaregiverPhone, loadConfigPhone, resetCaregiverPhone, saveCaregiverPhone, telHref } from './caregiver-phone.js';
import { deletePhoto, getPhoto, photoField, photoMap, photoThumb, photoViewer, savePhoto } from './photo.js';
import { askWithClip, askWithText, canRecord, clipTooShort, consentGiven, errorKind, giveConsent, markMicNote,
  micNoteNeeded, recordClip, voiceErrorText, voiceState, voiceStatus } from './voice.js';
import { chatScreen } from './chat.js';

const root = document.getElementById('app');
let thresholds;

// `screen` tracks where the user is so background refreshes never yank them out of a form/screen.
const show = (...nodes) => { screen = 'other'; root.replaceChildren(...nodes); };
let role = localStorage.getItem('cbm_role') || 'PATIENT';
let screen = 'home';

// ---- the dose alarm (docs/DECISIONS.md ADR-008) ----
const ALARM_DISMISSED = 'cbm_alarm_dismissed', NOTIF_SNOOZE = 'cbm_notif_snooze';
const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || 'null') ?? d; } catch { return d; } };
let ringingKey = null, ringingEl = null;

/** Rings when a dose's time has arrived and it is not logged. Runs on a timer, on focus, and on a push from the server. */
async function checkAlarm() {
  if (role !== 'PATIENT') return;   // the caregiver's phone never rings for her mother's dose
  const now = new Date();
  const [meds, scheds, logs] = await Promise.all([all('medications'), all('schedules'), all('dose_logs')]);
  const slots = todaySlots(meds, scheds, logs, now);
  if (ringingKey) {
    // The dose was logged somewhere else (she logged it, or the caregiver tapped "ماما خدت الدوا"): stop and stay quiet.
    if (!slots.some(s => slotKey(s) === ringingKey && s.status === 'PENDING')) closeAlarm();
    return;
  }
  const slot = dueAlarm(slots, now, { dismissed: dismissedKeys(readJSON(ALARM_DISMISSED, []), now) });
  if (slot) ringDose(slot);
}

function ringDose(slot) {
  ringingKey = slotKey(slot);
  startAlarm();
  ringingEl = alarmOverlay(slot, { onTaken: () => takeFromAlarm(slot), onDismiss: () => dismissAlarm(slot) });
}

/** Record the dose from the alarm screen. Same event as the due screen: one slot, resolved once. */
async function takeFromAlarm(slot) {
  closeAlarm();
  await writeAndQueue('dose_logs', { id: uuid(), schedule_id: slot.schedule.schedule_id, medication_id: slot.med.medication_id,
    scheduled_datetime_utc: slot.slotUtc, action_datetime_utc: new Date().toISOString(), status: 'TAKEN', logged_via: 'BIG_BUTTON' }, 'dose_log');
  flushOutbox(); toast(T.doseOk); home();
  checkAlarm();          // two doses can fall due together: ring the next one now instead of waiting for the tick
}

/** Quiet it without recording anything: the dose stays unlogged and shows as overdue on the home screen. */
function dismissAlarm(slot) {
  try { localStorage.setItem(ALARM_DISMISSED, JSON.stringify(dismissSlot(readJSON(ALARM_DISMISSED, []), slot))); }
  catch { /* storage unavailable: it may ring again, which is safer than never ringing */ }
  closeAlarm(); toast(T.alarmDismissed);
  checkAlarm();          // another dose may already be due; dismissing this one must not hide it
}

function closeAlarm() {
  stopAlarm();
  ringingEl?.remove(); ringingEl = null; ringingKey = null;
}

/** The permission question, asked only when she has a dose time for it to remind her about. Never on first load. */
function notifyCard(slots) {
  const snoozedUntil = Number(localStorage.getItem(NOTIF_SNOOZE) || 0);
  if (!shouldAskNotifications({ permission: permissionState(), slotCount: slots.length, snoozedUntil, role }, new Date())) return '';
  return h('div', { className: 'card ask' },
    h('h2', { textContent: T.notifAskTitle }),
    h('p', { className: 'muted', textContent: T.notifAskBody }),
    btn(T.notifAskYes, async () => {
      const p = await askNotificationPermission();
      if (p !== 'granted') { toast(p === 'unsupported' ? T.notifUnsupported : T.notifDenied, 7000); home(); return; }
      let r = 'FAILED';
      try { r = await enablePush(); } catch { r = 'FAILED'; }
      toast(r === 'OK' ? T.notifOn : r === 'UNSUPPORTED' ? T.notifIosInstall : T.pushFail, 9000);
      home();
    }, ''),
    btn(T.notifAskNo, () => {
      try { localStorage.setItem(NOTIF_SNOOZE, String(Date.now() + NOTIFY_SNOOZE_DAYS * 864e5)); } catch { /* ignore */ }
      home();
    }, 'ghost'));
}

async function loadThresholds() {
  // Server copy wins (single clinical source, may be physician-reviewed); cache it; fall back to cache, then the bundled default.
  try {
    if (cfg.url && cfg.token) {
      const r = await fetch(`${cfg.url}/v1/thresholds`, { headers: { Authorization: `Bearer ${cfg.token}` } });
      if (r.ok) { thresholds = await r.json(); localStorage.setItem('cbm_thr', JSON.stringify(thresholds)); return; }
    }
  } catch { /* offline: fall through */ }
  try { thresholds = JSON.parse(localStorage.getItem('cbm_thr') || 'null'); } catch { thresholds = null; }
  if (thresholds) return;
  try { thresholds = await (await fetch('./thresholds.default.json')).json(); }
  catch { thresholds = null; }
}

function ring(done, total) {
  const C = 2 * Math.PI * 40, off = total ? C * (1 - done / total) : C;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 96 96'); svg.setAttribute('width', 96); svg.setAttribute('height', 96); svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<circle class="track" cx="48" cy="48" r="40" fill="none" stroke-width="10"/><circle class="bar" cx="48" cy="48" r="40" fill="none" stroke-width="10" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${off}"/>`; // numbers only
  return h('div', { className: 'ring', role: 'img', ariaLabel: `${done}/${total}` }, svg, h('div', { className: 'num', textContent: `${done}/${total}` }));
}

function emptyCard(title, hint) {
  return h('div', { className: 'card empty' }, icon('pill', 56), h('h2', { textContent: title }), h('p', { className: 'muted', textContent: hint }));
}

/** The red tile is a real tel: link, not a button that runs a function: iOS opens the dialer from the anchor
 *  itself, in Safari and in the installed Home Screen app. One tap, then the phone's own "call this number?".
 *  Its icon and label are pointer-events:none in styles.css, because a child that swallows the tap is the usual
 *  reason a tel: link "does nothing" on iOS. The number comes from Settings, defaulted in config.json (ADR-010). */
function callTile() {
  const phone = loadCaregiverPhone(), href = telHref(phone);
  if (!href) return tile('alert', T.emergency, setupScreen, 'danger wide', T.cgPhoneMissing);
  const shown = displayPhone(phone);
  const a = h('a', { className: 'tile danger wide', href, onclick: () => chime() },
    icon('alert', 40),
    h('span', { className: 'tile-text' },
      h('span', { className: 'tile-label', textContent: T.emergency }),
      // dir=ltr: inside Arabic text the bidi algorithm otherwise moves the leading + to the end of the number
      h('span', { className: 'tile-sub', dir: 'ltr', textContent: shown })));
  a.setAttribute('aria-label', `${T.emergency} — ${shown}`);
  return a;
}

/** SOS is its own action, deliberately not the same tile as the call: it tells her daughter through the server,
 *  and it only says it was delivered when the server answered. With no connection it says to call instead. */
function sosTile() {
  return tile('bell', T.sendAlert, async () => {
    chime();
    await enqueue('sos', { id: uuid() });
    const r = await flushOutbox();
    const sent = sosDelivered(r);
    // "call her now" is only advice she can follow when there is a number to call (ADR-010)
    toast(sent ? T.sosSent : telHref(loadCaregiverPhone()) ? T.sosFailed : T.sosFailedNoNumber, 8000);
  }, 'sos wide');
}

/** No number, no call. Said on the home screen and not only in Settings: an emergency is the worst moment to find
 *  out the red tile has nowhere to dial. The tile itself refuses to be a link while this shows. */
function phoneWarning() {
  if (telHref(loadCaregiverPhone())) return '';
  return h('div', { className: 'card ask warn-card' },
    h('h2', { textContent: T.cgPhoneMissingTitle }),
    h('p', { className: 'muted', textContent: T.cgPhoneMissingBody }),
    btn(T.cgPhoneGo, setupScreen, 'small'));
}

async function home() {
  if (role === 'CAREGIVER') return goCgMenu();
  const now = new Date(), settings = loadSettings();
  const [meds, scheds, logs, rejected] = await Promise.all([all('medications'), all('schedules'), all('dose_logs'), all('rejected')]);
  const slots = todaySlots(meds, scheds, logs, now), prog = progress(slots), nxt = nextDue(slots, now);
  const date = new Intl.DateTimeFormat('ar-EG', { weekday: 'long', day: 'numeric', month: 'long', timeZone: TZ }).format(now);

  let top;
  if (!meds.length) top = emptyCard(T.emptyTitle, T.emptyHint);
  else if (prog.allDone) top = h('div', { className: 'hero done' }, ring(prog.taken, prog.total),
    h('div', { className: 'hero-body pop' }, h('p', { className: 'big-time', textContent: T.allDone }), h('p', { className: 'label', textContent: T.allDoneSub })));
  else if (nxt) top = h('div', { className: 'hero' }, ring(prog.taken, prog.total),
    h('div', { className: 'hero-body' }, h('p', { className: 'label', textContent: nxt.overdue ? T.overdueDose : T.nextDose }),
      h('p', { className: 'big-time', textContent: nxt.slot.time }), h('p', { className: 'med', textContent: nxt.slot.med.name_ar || nxt.slot.med.name_en })));
  else top = h('div', { className: 'hero' }, ring(0, 0), h('div', { className: 'hero-body' }, h('p', { className: 'med', textContent: T.noDosesToday })));

  show(
    h('div', { className: 'header' }, h('h1', { textContent: greeting(localHour(now), settings.name) }), h('p', { className: 'date', textContent: date })),
    phoneWarning(),
    greetingCard(now),
    rejected.length ? h('button', { className: 'link warn', textContent: T.rejectedNote, onclick: () => rejectedScreen({ show, back: home }) }) : '',
    top,
    notifyCard(slots),
    h('div', { className: 'tiles' },
      tile('pill', T.dueNow, dueScreen, 'primary wide'),
      tile('plus', T.addMed, () => addMedScreen(), 'wide'),
      // the two ways to record a reading, side by side: the camera fills the half-tile row and leaves no gap
      tile('pulse', T.logReading, readingScreen),
      cameraTile(),
      chatTile(),
      voiceTile(),
      callTile(),
      sosTile()),
    h('div', { className: 'row' },
      h('button', { className: 'link', textContent: T.appearance, onclick: () => appearanceScreen({ show, back: home }) }),
      h('button', { className: 'link', textContent: T.setup, onclick: setupScreen })),
  );
  screen = 'home';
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
      h('p', { className: `status ${st.taken ? 'ok' : 'warn'}` }, icon(st.taken ? 'check' : 'clock', 24), st.taken ? T.alreadyTaken : T.notTakenYet),
      h('button', { className: 'link', textContent: T.listen, onclick: () => speak(`${m.name_ar || m.name_en}. ${m.instructions_ar}. ${st.taken ? T.alreadyTaken : T.notTakenYet}`) }),
    );
    const medPhoto = await getPhoto('medication', m.medication_id);
    if (medPhoto) card.append(photoThumb(medPhoto, { label: T.photoMed, onClick: () => photoViewer(medPhoto, {
      onRemove: async () => { await deletePhoto('medication', m.medication_id); dueScreen(); } }) }));
    for (const s of mine) {
      const slot = slotToUtcIso(s.scheduled_time_local);
      const guard = canLogDose(logs, s.schedule_id, slot);
      // One block per slot: the time, then its own buttons. At the largest text size the old flat row let a
      // "skip" button drift away from the time it belonged to.
      const row = h('div', { className: 'dose-row' }, h('span', { className: 'time', textContent: s.scheduled_time_local }));
      const log = status => async () => {
        chime();
        await writeAndQueue('dose_logs', { id: uuid(), schedule_id: s.schedule_id, medication_id: m.medication_id,
          scheduled_datetime_utc: slot, action_datetime_utc: new Date().toISOString(), status, logged_via: 'BIG_BUTTON' }, 'dose_log');
        flushOutbox(); toast(T.doseOk); dueScreen();
      };
      if (!guard.ok) {
        row.append(h('p', { className: 'ok', textContent: T.slotTaken }));
      } else {
        if (guard.late) row.append(h('p', { className: 'warn', textContent: guard.existing.status === 'MISSED' ? T.slotMissed : T.slotSkipped }));
        if (!logWindowOpen(slot)) row.append(h('p', { className: 'muted', textContent: T.notYet }));
        else {
          const actions = h('div', { className: 'dose-actions' },
            btn(guard.late ? T.takeLate : T.taken, log('TAKEN'), 'green small'));
          if (!guard.late) {   // skip asks once: a mis-tap used to be a one-way door
            actions.append(btn(T.skip, () => actions.replaceChildren(
              h('p', { className: 'warn', textContent: T.skipConfirm }),
              btn(T.skipYes, log('SKIPPED'), 'red small'), btn(T.skipNo, () => dueScreen(), 'ghost small')), 'ghost small'));
          }
          row.append(actions);
        }
      }
      card.append(row);
    }
    cards.push(card);
  }
  show(h('div', { className: 'header' }, h('h1', { textContent: T.dueNow })), ...(cards.length ? cards : [emptyCard(T.emptyTitle, T.emptyHint)]), btn(T.back, home));
}

/** Digits as text, not type="number": an Arabic keypad types ٠١٢٣٤٥٦٧٨٩ and a number box silently drops them, so a
 *  reading that looked filled arrived as nothing (ADR-015). reading-input.js turns whatever she types into a number. */
function numberField(label, id) {
  const input = h('input', { id, type: 'text', inputMode: 'numeric', autocomplete: 'off', dir: 'ltr' });
  input.setAttribute('pattern', '[0-9٠-٩۰-۹]*');
  return h('label', {}, label, input);
}

/** The camera on the home screen: the tap itself opens the camera — iOS only opens it from a real gesture, so this
 *  handler must call into the reading screen synchronously — and the shot lands on the reading form with the photo
 *  already attached. It never guesses a value: she types what the meter shows, exactly as on the reading screen. */
function cameraTile() {
  return tile('camera', T.photoTile, () => readingScreen({ openCamera: true }));
}

function readingScreen(opts = {}) {
  const kind = h('select', { id: 'kind' }, h('option', { value: 'BP', textContent: T.bp }), h('option', { value: 'G', textContent: T.sugar }));
  const ctx = h('select', { id: 'ctx' }, h('option', { value: '', textContent: T.chooseContext }), h('option', { value: 'FASTING', textContent: T.fasting }),
    h('option', { value: 'AFTER_MEAL_2H', textContent: T.afterMeal }), h('option', { value: 'UNKNOWN', textContent: T.unknownCtx }));
  const msg = h('p', { className: 'msg' });
  const box = h('div', {});
  const photo = photoField({ label: T.photoReading });   // the meter display, if she wants it with the reading
  const save = async (confirmed = false) => {
    if (!thresholds) await loadThresholds();               // the bundled copy may just not have loaded yet
    if (!thresholds) { msg.textContent = T.notSaved; return; }   // say it was NOT saved; never "will be sent later"
    const v = id => parseField(document.getElementById(id)?.value);
    const isBP = kind.value === 'BP';
    const sys = v('sys'), dia = v('dia'), pulse = v('pulse'), glu = v('glu');
    // A blank box is not a zero. Name the box that is still empty, and keep the "not logical" message for a number
    // that really is impossible: this is the bug that blamed her good 107/79 reading (ADR-015).
    const missing = missingFields({ kind: kind.value, sys, dia, glu });
    if (missing.length) {
      msg.className = 'msg warn';
      msg.textContent = T.missingField[missing[0]];
      document.getElementById(missing[0])?.focus();
      return;
    }
    if (!isBP && !glucoseContextValid(ctx.value)) { msg.textContent = T.chooseContext; return; } // SAFETY.md 2.1
    const sev = isBP ? classifyBP(sys, dia, thresholds) : classifyGlucose(glu, ctx.value, thresholds);
    if (sev === 'INVALID') { msg.textContent = T.invalidReading; return; } // never auto-log implausible values
    if (sev.startsWith('CRITICAL') && !confirmed) { // neutral double-check only; no clinical advice (needs physician sign-off)
      msg.className = 'msg'; msg.textContent = T.confirmReading;
      // SAFETY.md 5: the numbers she is being asked to confirm are shown back to her, and the photo she took of the
      // meter is shown beside them. She is the check on the number, and she cannot be that check on a number she
      // cannot see next to the display it came from. No advice, no interpretation: the same digits, and the picture.
      const shown = isBP ? `${sys} / ${dia}${pulse ? ` · ${pulse}` : ''}` : `${glu}`;
      const check = h('div', { className: 'confirm-check' }, h('p', { className: 'confirm-values', textContent: shown }));
      const shot = photo.shot();
      if (shot) check.append(photoThumb({ blob: shot.blob, taken_at_utc: shot.taken_at_utc }, { onClick: () => photoViewer(shot, {}) }));
      box.replaceChildren(check, btn(T.confirmYes, () => save(true), 'green'), btn(T.confirmAgain, () => { box.replaceChildren(); msg.textContent = ''; }, 'ghost'));
      return;
    }
    box.replaceChildren();
    const id = uuid();
    await writeAndQueue('measurements', isBP
      ? { id, metric_type: 'BLOOD_PRESSURE', primary_value: sys, secondary_value: dia, pulse_bpm: pulse,
          unit: 'mmHg', capture_method: 'MANUAL', measured_at_utc: new Date().toISOString() }
      : { id, metric_type: 'BLOOD_GLUCOSE', primary_value: glu, unit: 'mg/dL', meal_context: ctx.value,
          capture_method: 'MANUAL', measured_at_utc: new Date().toISOString() }, 'health_measurement');
    // The photo belongs to the reading it was taken for. It is stored after the numbers, so a photo that fails
    // never costs her the reading; the photo itself never leaves the phone (ADR-011).
    const shot = photo.shot();
    if (shot) { try { await savePhoto('measurement', id, shot); photo.clear(); } catch { toast(T.photoNotSaved, 6000); } }
    msg.textContent = T.sev[sev] || '';
    msg.className = `msg ${sev}`;
    flushOutbox(); toast(T.savedOk); fillHistory();
  };
  const bpBox = h('div', {}, numberField(T.systolic, 'sys'), numberField(T.diastolic, 'dia'), numberField(T.pulse, 'pulse'));
  const gBox = h('div', { hidden: true }, numberField(T.glucose, 'glu'), ctx);
  kind.onchange = () => { bpBox.hidden = kind.value !== 'BP'; gBox.hidden = kind.value === 'BP'; };
  const history = h('section', {}, h('h2', { textContent: T.lastReadings }));
  const fillHistory = async () => {
    try {
      const rows = await fetchReadings(14, 10);
      const photos = await photoMap('measurement', rows.map(r => r.measurement_id));   // only this phone's photos
      history.replaceChildren(h('h2', { textContent: T.lastReadings }), readingsTable(rows, photos));
    } catch { /* offline: leave the heading alone */ }
  };
  show(h('h1', { textContent: T.logReading }), kind, bpBox, gBox, photo.el, btn(T.save, () => save(false), 'green'), msg, box, history, btn(T.back, home));
  // Still inside the tap that got here: the camera only opens from a real gesture (docs/DECISIONS.md ADR-015).
  if (opts && opts.openCamera === true) photo.open();
  fillHistory();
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
  const srv = h('div', { className: 'sugg' });
  const suggest = drugSuggester(srv, r => { chosen = { brand_en: r.name_en, generic: r.scientific_name }; name.value = r.name_en; });
  name.oninput = () => {
    chosen = null; suggest(name.value);
    sugg.replaceChildren(...searchCatalog(items, name.value).map(it => btn(`${it.brand_ar || it.brand_en} — ${it.generic}`, () => {
      chosen = it; name.value = it.brand_ar || it.brand_en; strength.value = (it.strengths || [])[0] || strength.value; sugg.replaceChildren();
    }, 'small')));
  };
  const photo = photoField({ label: T.photoMed });
  const save = async () => {
    if (!name.value.trim() || !strength.value.trim()) return;
    const id = uuid();
    await writeAndQueue('medications', { id, medication_id: id, name_en: chosen?.brand_en || name.value.trim(), name_ar: name.value.trim(),
      strength: strength.value.trim(), instructions_ar: how.value.trim() || '—', is_active: 1,
      generic_ingredient: chosen?.generic || null, interaction_tags: chosen?.tags || [],
      approval_status: 'PENDING_CAREGIVER_REVIEW', source_type: 'OTC_SELF_ADDED' }, 'medication');
    let photoSaved = true;
    const shot = photo.shot();
    if (shot) { try { await savePhoto('medication', id, shot); } catch { photoSaved = false; } }   // stays on this phone
    flushOutbox(); toast(photoSaved ? T.medAdded : T.photoNotSaved, photoSaved ? 2600 : 6000); home();
  };
  show(h('h1', { textContent: T.addMed }), name, sugg, srv, strength, how, photo.el, btn(T.save, save, 'green'), btn(T.back, home));
}


/** The tile reads like the emergency one: icon, then two lines. A half-width tile here left an empty cell in the
 *  grid, and this is the action she asked for, so it gets a row of its own. */
/** The chat (docs/DECISIONS.md ADR-016): text first, the microphone as one more way in. */
function chatTile() {
  return h('button', { className: 'tile wide', onclick: () => chatScreen({ show, back: home }) },
    icon('chat', 40),
    h('span', { className: 'tile-text' },
      h('span', { className: 'tile-label', textContent: T.chat }),
      h('span', { className: 'tile-sub', textContent: T.chatSub })));
}

function voiceTile() {
  return h('button', { className: 'tile wide', onclick: voiceScreen },
    icon('mic', 40),
    h('span', { className: 'tile-text' },
      h('span', { className: 'tile-label', textContent: T.voice }),
      h('span', { className: 'tile-sub', textContent: T.voiceTileSub })));
}

/** The voice assistant (docs/DECISIONS.md ADR-014).
 *
 * Order matters and is the whole safety story: ask the server whether it can hear at all, say in one line where the
 * recording goes, then record at most 8 s, then show what was heard next to the answer, then read the answer out.
 * It never writes anything: the assistant reads back what is logged, and anything clinical goes to the doctor line.
 * Four ways it can be unavailable are each said plainly instead of becoming a dead button: no model on the server,
 * no recorder in this browser, no network, and no consent yet. */
async function voiceScreen() {
  const head = h('h1', { textContent: T.voice });
  const status = await voiceStatus();
  const st = voiceState({ status, online: navigator.onLine, consent: consentGiven(), canRecord: canRecord() });

  if (st === 'ask') {
    return show(head, h('div', { className: 'card ask' },
      h('p', { textContent: T.voiceWhatLeaves }),
      h('p', { className: 'small-note', textContent: T.voiceNoAdviceNote }),
      btn(T.voiceConsentYes, () => { giveConsent(); voiceScreen(); }, 'green'),
      btn(T.voiceConsentNo, home, 'ghost')), btn(T.back, home));
  }
  if (st !== 'ready') {
    const kind = st === 'offline' ? 'offline' : st === 'off' ? 'off' : 'unsupported';
    return show(head, h('div', { className: 'card' },
      h('p', { textContent: voiceErrorText(kind, T) }),
      h('p', { className: 'small-note', textContent: T.voiceNoAdviceNote })), btn(T.back, home));
  }

  const msg = h('p', { className: 'msg' });
  const heard = h('p', { className: 'voice-heard' });
  const note = h('p', { className: 'small-note' });
  const answer = h('div', { className: 'card voice-answer', hidden: true });
  const label = h('span', { textContent: T.voiceStart });
  let busy = false, stopFn = null;

  const render = out => {
    heard.textContent = `${T.voiceYouSaid}: ${out.heard || '—'}`;
    answer.replaceChildren(
      h('h2', { textContent: T.voiceAnswer }),
      h('p', { className: 'voice-reply', textContent: out.reply }),
      btn(T.voiceAgain, () => speak(out.reply), 'ghost small'));
    answer.hidden = false;
    speak(out.reply);   // the device's own voice; the button is the path that always works, because it is a fresh tap
  };

  const talk = h('button', { className: 'voice-record', onclick: async () => {
    if (busy) { stopFn?.(); return; }          // the same button stops it: one target, no second thing to find
    busy = true; talk.classList.add('recording'); label.textContent = T.voiceListening;
    if (micNoteNeeded()) { note.textContent = T.voiceMicNote; markMicNote(); }   // the prompt returns every launch
    try {
      const { blob, ms } = await recordClip({ onStop: s => { stopFn = s; } });
      busy = false; stopFn = null; talk.classList.remove('recording'); label.textContent = T.voiceStart;
      if (clipTooShort(ms)) { msg.textContent = T.voiceShort; return; }
      label.textContent = T.voiceThinking;
      const out = await askWithClip(blob);
      label.textContent = T.voiceStart;
      render(out);
    } catch (err) {
      busy = false; stopFn = null; talk.classList.remove('recording'); label.textContent = T.voiceStart;
      msg.textContent = voiceErrorText(err?.kind || errorKind(err), T);
    }
  } }, icon('mic', 48), label);

  const typed = h('input', { placeholder: T.voiceType, autocomplete: 'off' });
  const send = btn(T.voiceSend, async () => {
    const text = typed.value.trim();
    if (!text) return;
    try { render(await askWithText(text)); typed.value = ''; }
    catch (err) { msg.textContent = voiceErrorText(err?.kind || errorKind(err), T); }
  }, 'ghost');

  show(head,
    h('div', { className: 'card' }, h('p', { textContent: T.voiceIntro }), h('p', { className: 'small-note', textContent: T.voiceWhatLeaves })),
    talk, note, msg, heard, answer,
    h('label', {}, typed), send,
    btn(T.back, home));
}

function setupScreen() {
  const url = h('input', { value: cfg.url, placeholder: 'https://…' });
  const tok = h('input', { value: cfg.token, type: 'password' });
  // The emergency number is a setting, not a value buried in the code: it ships as a default in config.json and
  // she can change it here, or put the default back with one tap (ADR-010).
  const phone = h('input', { value: loadCaregiverPhone(), type: 'tel', inputMode: 'tel', placeholder: defaultPhone() || '+20…' });
  show(h('h1', { textContent: T.setup }),
    h('label', {}, T.cgPhone, phone, h('p', { className: 'small-note', textContent: T.cgPhoneHint })),
    defaultPhone() ? btn(T.cgPhoneReset, () => { phone.value = resetCaregiverPhone(); toast(T.cgPhoneResetDone); }, 'ghost') : '',
    h('label', {}, T.serverUrl, url), h('label', {}, T.token, tok),
    btn(T.save, async () => { cfg.set(url.value.trim(), tok.value.trim()); saveCaregiverPhone(phone.value);
      await detectRole(); await pullDown(); home(); }, 'green'),
    role === 'PATIENT' ? btn(T.enablePush, async () => { try { alert((await enablePush()) === 'OK' ? T.pushOk : T.pushFail); } catch { alert(T.pushFail); } }) : '',
    btn(T.diag, () => diagnosticsScreen({ show, back: setupScreen }), 'ghost'),
    btn(T.back, home));
}

applyTheme(loadSettings());
const cg = caregiverApp({ show, home, setup: setupScreen });
async function goCgMenu() { await cg.menu(); screen = 'cg-menu'; }
const refreshData = () => pullDown().then(r => { if (r && screen === 'home') home(); });

async function detectRole() {
  try { role = (await getMe()).role; localStorage.setItem('cbm_role', role); } catch { /* offline: keep cached role */ }
}

addEventListener('online', () => { flushOutbox(); refreshData(); });
// The alarm tick: a dose's time arriving is checked locally every 15 s while the app is open, and immediately when
// she comes back to it or the server pushes. Cheap: three small IndexedDB reads.
installAudioUnlock();   // the first real tap unlocks sound for the rest of the session
setInterval(checkAlarm, 15000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkAlarm(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data?.type === 'cbm-dose-alarm') checkAlarm(); });
// While the app is open: refresh data and (caregiver) the alert badge. Also acts as the patient heartbeat for the stale-device alert.
setInterval(() => {
  if (document.visibilityState !== 'visible') return;
  flushOutbox(); refreshData();
  if (role === 'CAREGIVER' && screen === 'cg-menu') goCgMenu();
}, 60000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js');
await loadThresholds();
await loadGreetingBank();   // the morning line's words; also precached by the service worker, so this works offline
await loadConfigPhone();    // the emergency tile's default number, then whatever the family set on this phone
await detectRole();
home();
flushOutbox(); refreshData();
checkAlarm();   // catch up: a dose that came due while the app was closed (inside the ring window) rings now
