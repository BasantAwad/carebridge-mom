// The chat (docs/DECISIONS.md ADR-016). A text box first; the microphone is one more way to put a question in.
//
// This screen decides nothing about what may be asked. The server refuses medical, dose and number questions before
// a search query is ever built, and only the server talks to the search engine. What lives here is (a) answering from
// the phone's own copy when there is no network at all, and (b) saying plainly, on screen, what leaves the house.
import { T } from './i18n.js';
import { api } from './api.js';
import { all } from './db.js';
import { btn, h } from './dom.js';
import { icon } from './icons.js';
import { cfg } from './sync.js';
import { localAnswer } from './chat-logic.js';
import { clipTooShort, consentGiven, errorKind, giveConsent, recordClip, transcribeClip, voiceErrorText } from './voice.js';

/** Only https links ever become something to tap, whatever the server said. */
const safeLinks = links => (Array.isArray(links) ? links : []).filter(l => l && /^https:\/\//i.test(String(l.url || '')));

const domainOf = url => { try { return new URL(url).hostname; } catch { return ''; } };

export async function chatScreen({ show, back }) {
  const head = h('h1', { textContent: T.chatTitle });
  // The one plain line the family asked for, on the screen before any search can happen.
  const leaves = h('p', { className: 'small-note chat-leaves', textContent: T.chatLeaves });
  const status = h('p', { className: 'small-note chat-status' });
  const consentBox = h('div', {});
  const log = h('div', { className: 'chat-log', role: 'log', 'aria-live': 'polite' });
  const input = h('input', { type: 'text', className: 'chat-input', placeholder: T.chatPlaceholder,
    autocomplete: 'off', enterkeyhint: 'send', maxlength: 300 });
  const send = h('button', { className: 'big chat-send', textContent: T.chatSend });
  const mic = h('button', { className: 'chat-mic', 'aria-label': T.chatMic, title: T.chatMic }, icon('mic', 24));
  let busy = false, stopFn = null;

  const bubble = (cls, text) => {
    const b = h('div', { className: `chat-bubble ${cls}`, textContent: text });
    log.append(b);
    log.scrollTop = log.scrollHeight;
    return b;
  };

  const showLinks = links => {
    const list = safeLinks(links);
    if (!list.length) return;
    const box = h('div', { className: 'chat-links' }, h('p', { className: 'small-note', textContent: T.chatLinks }));
    for (const l of list) {
      box.append(h('a', { className: 'chat-link', href: l.url, target: '_blank', rel: 'noopener noreferrer' },
        h('span', { className: 'chat-link-title', textContent: l.title || l.url }),
        h('span', { className: 'chat-link-domain', textContent: domainOf(l.url) })));
    }
    log.append(box);
    log.scrollTop = log.scrollHeight;
  };

  const render = out => {
    const kind = out.kind || 'answer';
    const cls = kind === 'refused' ? 'bot warn' : kind === 'unavailable' ? 'bot muted' : 'bot';
    bubble(cls, out.reply || '');
    if (kind === 'search') showLinks(out.links);
  };

  const stores = async () => {
    try {
      const [meds, schedules, logs, measurements] = await Promise.all(
        [all('medications'), all('schedules'), all('dose_logs'), all('measurements')]);
      return { meds, schedules, logs, measurements };
    } catch {
      return {};       // storage unavailable: the local half answers what it can and the server does the rest
    }
  };

  const ask = async () => {
    const text = input.value.trim();
    if (!text || busy) return;
    input.value = '';
    bubble('me', text);
    // The phone's own copy answers first: her next dose and her last reading are already on it, and they must keep
    // working when the server or the network is gone.
    const local = localAnswer(text, await stores());
    if (local.kind !== 'server') { render(local); return; }
    if (!navigator.onLine || !cfg.url) { bubble('bot muted', T.chatOffline); return; }
    busy = true; send.disabled = true; mic.disabled = true;
    const wait = bubble('bot muted', T.chatThinking);
    try {
      const out = await api('/v1/assistant/chat', { method: 'POST', body: JSON.stringify({ text }) });
      wait.remove();
      render(out);
    } catch {
      wait.remove();
      bubble('bot muted', T.chatNoServer);      // never a dead end: say which part is missing
    } finally {
      busy = false; send.disabled = false; mic.disabled = false;
      log.scrollTop = log.scrollHeight;
    }
  };

  const record = async () => {
    if (!globalThis.navigator?.mediaDevices?.getUserMedia) { bubble('bot muted', T.voiceUnsupported); return; }
    busy = true; mic.classList.add('recording');
    try {
      const { blob, ms } = await recordClip({ onStop: s => { stopFn = s; } });
      busy = false; stopFn = null; mic.classList.remove('recording');
      if (clipTooShort(ms)) { bubble('bot muted', T.voiceShort); return; }
      const out = await transcribeClip(blob);      // the words only: the question is then asked as text
      const heard = String(out.heard || '').trim();
      if (!heard) { bubble('bot muted', T.voiceShort); return; }
      input.value = heard;
      await ask();
    } catch (err) {
      busy = false; stopFn = null; mic.classList.remove('recording');
      bubble('bot muted', voiceErrorText(err?.kind || errorKind(err), T));
    }
  };

  const askConsent = () => {
    consentBox.replaceChildren(h('div', { className: 'card ask' },
      h('p', { textContent: T.voiceWhatLeaves }),
      h('p', { className: 'small-note', textContent: T.voiceNoAdviceNote }),
      btn(T.voiceConsentYes, () => { giveConsent(); consentBox.replaceChildren(); record(); }, 'green'),
      btn(T.voiceConsentNo, () => consentBox.replaceChildren(), 'ghost')));
  };

  mic.onclick = () => {
    if (busy) { stopFn?.(); return; }        // the same button stops it
    if (!consentGiven()) { askConsent(); return; }
    record();
  };
  send.onclick = ask;
  input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ask(); } };

  show(h('div', { className: 'chat-screen' },
    head, leaves, status, consentBox, log,
    h('div', { className: 'chat-composer' },
      input,
      h('div', { className: 'chat-actions' }, mic, send)),
    h('p', { className: 'small-note', textContent: T.voiceNoAdviceNote })),
  btn(T.back, back));

  // What the search can do right now, in one line: whether the family server has a working engine behind it.
  (async () => {
    if (!cfg.url) { status.textContent = T.chatNoServer; return; }
    try {
      const s = await api('/v1/assistant/status');
      status.textContent = s.search_available ? '' : (s.search_configured === false ? T.chatSearchOff : T.chatSearchDown);
    } catch { status.textContent = T.chatNoServer; }
  })();
}
