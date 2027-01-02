# Architecture Decision Records

## ADR-001 — Everything must be free and open source
Constraint from the owner: no budget, no publishing, personal use on a family phone over home Wi-Fi.
**Allowed:** OSI-licensed software; GitHub free (public repo + Pages + Actions); self-hosting on a PC/laptop already owned; free tiers *only if no card is required*.
**Banned:** Apple Developer Program ($99/yr), Google Play fee, paid VPS, paid APIs, Firebase Blaze, any card-gated tier.

## ADR-002 — PWA instead of native APK/IPA (supersedes "USB-sideloaded Android builds" in SRAD v2.2)
Need: mom's phone and caregiver's Samsung must both work, iPhone possible, zero cost.
- Native iOS without a paid account = 7-day certificate (AltStore/Sideloadly) → app dies weekly on mom's phone. Rejected.
- Native Android APK over USB works, but doubles the codebase and still leaves iPhone unsupported.
- **PWA** installs on both iPhone (Safari → Add to Home Screen) and Android (Chrome → Install), hosted free on GitHub Pages, updates automatically, one codebase.

**Consequences (accepted, mitigated):**
| Lost capability | Mitigation |
|---|---|
| Exact local alarms when app closed (`SCHEDULE_EXACT_ALARM`, boot receiver) | Server-side scheduler + Web Push reminders (Phase 1) + always-visible due list + **server marks MISSED and alerts caregiver** (done) |
| Bypass Do-Not-Disturb / full-screen intent | Not possible in a PWA. Caregiver side uses the **ntfy** app at urgent priority; document Samsung battery/DND settings. Revisit Capacitor Android wrapper in Phase 4 if needed. |
| Samsung One UI battery killing | Applies to the ntfy app (and Chrome PWA); checklist in `DEPLOY_FREE.md` |
| On-device SQLite FTS5 | IndexedDB + small in-memory index (catalog is small) or SQLite-WASM later |

## ADR-003 — Backend: FastAPI + SQLite (single household), self-hosted
Two shared bearer tokens (PATIENT, CAREGIVER) compared in constant time. PostgreSQL from SRAD v2.2 dropped: one patient, one caregiver; SQLite WAL is sufficient and zero-ops. Schema stays PostgreSQL-compatible.

## ADR-004 — Push to caregiver via ntfy, with polling safety net
ntfy is open source with Android and iOS apps. Payloads are generic (no PHI). `/v1/alerts/unacknowledged` is the source of truth; push is best-effort. Self-hosted ntfy preferred over public ntfy.sh (privacy). `TODO(verify)`: exact ntfy self-host + iOS (`upstream-base-url`) setup from current ntfy docs before documenting steps as final.

## ADR-005 — Reaching the home server from phones for free
Phones are on different networks at times; PWA is HTTPS (GitHub Pages) so the API must be **HTTPS** (browsers block mixed content). Options, all `TODO(verify current free-tier terms)`: Tailscale Funnel/Serve, Cloudflare Quick Tunnel (random ephemeral URL) or Named Tunnel (needs a domain, which costs money). Decision deferred until owner picks; see `DEPLOY_FREE.md`.

## ADR-006 — AI features are optional, last, and fenced
LLM/VLM/STT/TTS (Phase 3) run on the owner's PC via Ollama/faster-whisper/Piper. They never decide anything clinical. Vision outputs always go through human confirmation. Qwen2.5-VL / Whisper quality on Egyptian-Arabic handwriting/dialect is a **hypothesis**; a small labelled eval set (`docs/ROADMAP.md` P3-0) must pass before enabling.

## ADR-007 — No frontend framework, no build step
Vanilla ES modules: fewer places for an AI to hallucinate APIs, no toolchain to break, trivially deployable to Pages.

## ADR-008 — The dose alarm: local siren while open, push while closed
A native alarm (`SCHEDULE_EXACT_ALARM`, full-screen intent) is not available to a PWA (ADR-002), so the alarm is two
mechanisms behind one rule: **ring only for a dose that is due and not logged, and never record a dose by silencing it.**
- **App open:** a 15 s local tick picks the due dose from `todaySlots` (`web/src/alarm-logic.js`), rings a WebAudio
  two-tone siren with vibration, and covers the screen with an `alertdialog` (`web/src/alarm.js`). Sound is unlocked by
  the first real gesture and the `AudioContext` is kept alive (`web/src/audio.js`): the only way round autoplay blocking.
- **App closed:** Web Push with `{alarm:true, url:"./?dose=1", vibrate, requireInteraction}`. The OS plays its own
  sound; `vibrate`/`requireInteraction` are honoured on Android and desktop Chrome and ignored on iOS. The service
  worker also messages any open window so the in-app alarm rings without her tapping the notification.
- **Silence:** logging the dose (on any device) or dismissing it for that slot. A dismissal is remembered for 24 h and
  covers that one slot only, and writes no dose log: the dose stays overdue and visible on the home screen.
- **Ring window: 30 minutes.** A dose that came due longer ago shows as overdue instead of ringing, so opening the app
  at night never blasts an alarm for breakfast.
- **Permission:** asked as a card on the home screen, in Arabic, only once she has a dose time to be reminded about
  (never on first load); «مش دلوقتي» snoozes the question for 3 days. Never asked on the caregiver phone.
- **Cost:** no new dependency, no schema change (`logged_via` stays `BIG_BUTTON`; the CHECK constraint is unchanged).
- **Known limit (README table):** the notification sound is the phone's, silent mode still wins, and a closed PWA
  cannot ring at all without the push. The caregiver alert and the always-visible due list remain the safety net.

## ADR-009 — The morning line: one warm sentence, deterministic, off by one tap
The owner asked for small affectionate notifications in Egyptian Arabic («صباح الفل يا ست الكل», «وحشاني»).
- **Voice.** Egyptian, spoken, daughter to mother. Short lines, no question marks, no health words, nothing to
  answer. The bank and the timing live in `shared/greetings.json`; `validate_bank` refuses a question, a health
  word, a duplicate, a multi-line entry, or fewer than three lines (below three, "never twice in a row" is a loop).
- **One rotation, two languages.** A 32-bit LCG plus Fisher-Yates, seeded by the cycle number, implemented in
  `backend/app/greetings.py` and `web/src/greeting-logic.js` and pinned together by `shared/greeting_vectors.json`
  — the same pattern the clinical thresholds use. She must never get a push and then open the app to other words.
- **Schedule.** Base **12:00 local**, the hour the owner chose for her mother (2027-01-02: «Morning text Is 12 pm»);
  20-minute steps to 13:00, and a 40-minute guard around every dose reminder (the dose time and each reminder
  offset). No room → no greeting that day. Marked sent *before* sending: one a day at most beats a retry, and a
  missed push still leaves the line on the home screen. Skipped when her phone already opened the app that morning.
  The in-app window (05:00–14:00) is wider than the push so the line is already on screen when the push lands.
- **Push shape.** `{title: line, body: "", url: "./", kind: "greeting"}`: no alarm flag, no `tag`, no `renotify`,
  no `requireInteraction`, no `vibrate`. iOS ignores most of those, silent mode wins over all of them, and a greeting
  must never look urgent.
- **Off.** Three layers, because "permanent" has to survive a dead connection, a stale server and a shell upgrade:
  the per-device setting (`cbm_ui.greet`), a `cbm-prefs` cache entry the service worker reads before showing a
  pushed line, and a queued `greeting_pref` event the server applies to `kv('greeting')`.
- **Cost.** No new dependency, no schema change: `kv`, the outbox, the sync event and the push path already exist.

## ADR-010 — The red button dials: a `tel:` link, and the number is a setting with a shipped default
The owner asked for her own number to be in the app so that, when her mother taps the emergency button, "it goes to
her phone call and actually calls" (2027-01-02).
- **Mechanism.** The emergency tile is an `<a href="tel:…">`, not a button with a handler. iOS opens the Phone app
  from the link itself, in Safari and in the installed Home Screen app, and shows its own "call this number?" before
  dialling. Nothing in the app can dial without that confirmation, and nothing pretends to.
- **Two traps that make `tel:` links "do nothing" on iOS, both avoided:** a child element inside the link that
  becomes its own hit target (the SVG and the label are `pointer-events:none` in `styles.css`), and a bare
  non-E.164 number beside Arabic text, which the bidi algorithm reorders (`dir="ltr"` and a grouped display form).
- **The number is never committed, and the phone owns it.** The owner asked for it to come out of the repo
  (2027-01-02), so `web/config.json` ships `caregiver_phone: ""` and the number is typed once in الإعدادات on her
  phone, where it is kept (`localStorage cbm_cg_phone`). Nothing in git carries it: not the config, not the tests, not
  the docs — a test scans `web/` and `shared/` for an Egyptian mobile number and fails if one appears, and `AGENTS.md`
  §2 now holds by construction. The value committed earlier is still in the git history; removing it from history
  needs a rewrite, which is the owner's call, not an agent's.
- **The deploy secret is a convenience, not a requirement.** `.github/workflows/pages.yml` writes `web/config.json`
  from the `CAREGIVER_PHONE` repository secret **when it is set**, so nobody has to type the number on the phone. When
  it is not set the deploy still succeeds, with an empty number and a `::warning::` in the Actions log: a workflow that
  cannot run at all is a worse failure than an app that asks for the number once. (The PAT used for this project
  cannot create Actions secrets — 403 — so the workflow must not depend on one existing.)
- **A missing number is loud at runtime, never a silent dead dial.** With no number the home screen shows a red
  warning card above everything else, the tile is a button that opens Settings rather than a `tel:` link, the Settings
  reset chip is hidden (there is no deploy default to go back to), and the SOS failure message no longer tells her to
  call a number the app does not have. She is told, on the screen she actually looks at, that the red button has
  nowhere to dial.
- **The service worker does not freeze it.** `config.json` is network-first in `sw.js`, with the cached copy used only
  when there is no network: a shell-cached number would otherwise keep an old value for the life of the cache.
- **Unverified:** that her iPhone opens the dialer from the installed app. WebKit's iOS 7 bug (non-web schemes dead in
  standalone mode) was fixed long ago, but it is a device test, not a code claim: `OPEN_QUESTIONS.md`.
- **No usable number, no link.** If `config.json` cannot be read and nothing was set, the tile is a button that opens
  Settings and says to write the number: never a link that opens an empty dialer.
- **SOS stays separate** (the owner's explicit instruction): its own tile, server-side delivery, and it only says
  "delivered" when the server answered. The two emergency actions no longer share one screen.
## ADR-011 — Photos stay on the phone, and nothing reads them
Readings and medications can carry a photo (a meter display, a box). The owner asked for the camera to open directly,
for the picture to belong to the record, and for the app to be honest about it.
- **Capture.** `<input type="file" accept="image/*" capture="environment">` opens the camera app directly on iOS,
  installed app included; «من الصور» beside it is a plain `accept="image/*"` input, which on iOS offers Photo Library /
  Take Photo / Choose File. No `getUserMedia`, no camera permission prompt, no preview to build.
- **Storage.** Re-encoded through a canvas to a JPEG with a 1280 px long edge and 0.72 quality (a 4 MB camera photo
  becomes ~150 KB), then stored in the IndexedDB `photos` store keyed `measurement:<id>` / `medication:<id>`. The
  canvas also normalises EXIF rotation and iOS's HEIC.
- **Privacy.** The photo is never put in the outbox, never sent to the server, never in a push. `SAFETY.md` §4 allows
  "local or the owner's server"; this takes the stricter half. Consequence, stated in the UI and the README: the
  caregiver's printed summary cannot include it, so the photo is for showing the phone at the appointment. A synced
  photo would need its own endpoint and its own failure mode, so that a rejected photo can never take a reading with
  it (a base64 photo inside the measurement event could get the whole reading rejected). Recorded as a follow-up, not
  built.
- **Order.** The reading is written first and the photo second: a photo that fails says so ("القياس اتسجل، بس الصورة ما
  اتخزنتش") and never costs her the numbers.
- **No OCR.** The app reads nothing out of the picture and says so on the form («مفيش حاجة بتتقري منها»). A photo of a
  display next to the value she typed is what makes it useful to a doctor later; an unverified extraction is not.
  `ROADMAP.md` P3-0 still gates any OCR.

## ADR-012 — There is no voice tile, and the reason is a platform limit, not a missing afternoon
The home screen had «اسأل المساعد الصوتي» with «قريبًا». The owner asked for it to work or to go. It went.
- **What the platform actually does (checked 2027-01-02, sources below).** `webkitSpeechRecognition` exists in Safari
  tabs on iOS 14.5+; it is **not available in web apps added to the Home Screen** (caniuse's note; Apple's WebKit bug
  225298, "Speech recognition service is not available", still resolved LATER with no fix announced). Siri or
  Dictation has to be enabled in Settings or the API is absent. In an installed app WebKit asks for the microphone
  again on every cold launch. Where it does start, it can stop producing results with no `onresult`, no `onerror` and
  no `onend` (bug 321436, iOS 26.6), which is a dead button she cannot tell from a slow one.
- **Whose recogniser it is.** Recognition would be the system's (Siri/Dictation), not the app's. Whether a given
  utterance is transcribed on-device or sent to Apple is not something the app can control, verify or promise, and the
  app's privacy model is exactly that promise: health data stays on the family phones and the owner's server, no third
  parties. An elderly woman's voice in her home is the most sensitive audio this app would ever hold.
- **Why not an on-device model.** A browser STT model large enough to be usable (~40 MB) on an iPhone 11, for
  Egyptian Arabic, with no eval data, is a hypothesis, not a plan. The repo's own P3-0 rule forbids shipping one
  without a labelled eval set.
- **Decision.** Remove the tile; keep `speechSynthesis` read-aloud (device TTS, nothing leaves the phone). The
  compliant path is Phase 3: self-hosted transcription on the owner's PC (`faster-whisper`) behind the configured
  backend, with the consent text and the eval set that go with it. Until then the home screen has five actions and
  none of them lies.
- **Sources.** caniuse.com/speech-recognition (Safari on iOS 14.5–27.3 partial; note on home-screen apps and Siri);

## ADR-013 — A build stamp, and a way out of a stale shell
A phone showed «قريبًا» on a tile that two deploys had already replaced: iOS was serving the old app shell out of the
service-worker cache, and working out which build a phone was running took a round of guesswork. The app now answers
that itself, and can fix it itself.
- **Which build is this?** `web/src/build-info.js` exports `{commit, built_at}`. The committed copy says `dev`; the
  Pages workflow overwrites it from `GITHUB_SHA` and the build time. It is a module rather than a fetched JSON on
  purpose: it is precached with the shell, so a stale phone reports the build it is *actually running*, not whatever
  the newest deploy left in a cache. Shown as the first two rows of الإعدادات → حالة التطبيق (نسخة التطبيق / وقت البناء)
  and logged once to the console on start.
- **Why the shell goes stale at all.** A browser reinstalls a service worker only when `sw.js` itself changes. A deploy
  that touches only app modules leaves `sw.js` byte-identical, so the old shell keeps being served indefinitely. The
  deploy therefore appends `// build <sha>` to `web/sw.js`: every deploy is a new worker, which refetches the shell.
- **The way out.** «تحديث التطبيق» on the same screen unregisters the worker, deletes the app caches and reloads. It
  refuses with no connection (deleting the offline copy first would leave nothing to load), and it keeps `cbm-prefs`,
  the morning-line switch, so a wipe cannot silently turn a pushed line back on. Readings, doses, photos and settings
  live in IndexedDB and localStorage and are untouched; the screen says so in Arabic.
- **It cannot rescue a phone whose build predates the button.** That one has to be cleared once by hand (Safari →
  website data) or reinstalled. From this deploy on, the `sw.js` stamp makes updates land without anyone pressing
  anything.

## ADR-015 — The reading boxes: an empty box is not a zero, and Arabic digits are digits
She entered 107/79 with a pulse of 85 and got «القراءة دي مش منطقية». Reproduced on 2027-01-02, and it was two bugs
behind one message:
- **Her numbers were fine.** Typed as ASCII, 107/79 saves and reads NORMAL. The guard never rejected that reading.
- **An empty box was `Number('') = 0`**, and 0 is outside every physiological range, so a half-filled form blamed the
  reading. It now names the box that is empty («اكتبي الضغط الواطي الأول») and focuses it; only a genuinely impossible
  number gets the implausible message.
- **The likely culprit is the keypad.** An Arabic keyboard types ٠١٢٣٤٥٦٧٨٩, and `<input type="number">` silently drops
  them: on the phone the form looked filled and the app received nothing, which produced the same message. The boxes
  are `type="text" inputmode="numeric"` now and `web/src/reading-input.js` converts Arabic-Indic and Persian digits
  (and the separators a phone keyboard inserts) into a number. A character that is not a digit leaves the box empty
  rather than making a silently wrong value ('1O7' is not 17).
- **The camera tile.** «صوّر القياس» sits beside «تسجيل قياس»: the tap itself opens the camera (iOS only opens it from a
  real gesture, so the tile calls into the reading screen synchronously), the shot lands on the form with the photo
  already attached, and she types what the meter shows. Nothing is read out of the picture. «إضافة فيتامين أو دوا» went
  full width so the two reading tiles can share a row and the grid keeps no gap.
  bugs.webkit.org 225298 and 321436; MDN/WebKit behaviour for `capture` and file inputs on iOS.

## ADR-013 — Reading a meter display on the phone, and what it is allowed to say

The owner asked for the camera to read the meter and the medicine box (P3-1). This records the meter half: how it is
read, what it may do with what it reads, and what has been measured.

- **On the phone, with no model and no network.** The reader is seven-segment decoding, not OCR: an LCD draws its
  digits from seven bars, so a digit can be *checked* against those bars instead of guessed. It is plain arithmetic
  over a canvas `ImageData` (`web/src/vision/seven.js`), so the photo never leaves the phone and there is no new
  dependency, no download, and no CDN (ADR-001, AGENTS.md 2).
- **It is built to abstain.** Every digit carries a score; one doubtful digit drops the whole number; a number outside
  the physiological bounds in `shared/thresholds.default.json` is refused; and the form's kind (ضغط / سكر) decides
  which fields may be filled, so a systolic can never be offered as a glucose value. SAFETY.md 5 is unchanged: nothing
  is written to the record until she has seen the number and confirmed it.
- **The panel is found before the digits.** A photo of a meter is not a document scan: the display has to be located,
  and the threshold that separates bars from glass taken from the glass itself, or a dark meter on a white table is
  split into "meter" and "table" and the digits are lost.
- **Measured, not claimed.** `tools/vision/` runs the shipped decoder over a folder of photos and scores it with the
  P3-0 harness: exact match, abstain rate and confident-error rate. The numbers and their caveats are in
  `docs/eval/README.md`. On 2027-01-02 the reader was exact on 3 of 3 clean displays, exact on 9 of 20 mildly degraded simulated captures
  (all five glucose meters among them), abstained on 37 of 40 heavily degraded ones, and read
  none of the 4 real photographs available. It is **not** wired into the reading screen yet, because
  a reader that cannot read a real photo would only take her time.
- **Amended 2027-01-02: the reading stage is a learned classifier, and it is not switched on yet.** The grid fit was
  abandoned after three attempts (`docs/eval/mom-meters/README.md`); what replaces it is a small MLP over a 16x24
  band-passed cell patch with an explicit unsure class, trained on simulated glyph cells whose light is matched to this
  family's photographs and never on the photographs themselves, with the weights as a JSON module so the app keeps its
  no-dependency, no-network rule. It abstains when a cell is not one of the ten digits, keeps the 0.85 floor, and is
  measured by the same harness (`--reader learned`). It is **built and measured, not enabled**: on the eight real
  photographs it read one and got it wrong (61 for a display reading 10), while the grid decoder read none and got
  none wrong. `readDisplay()` therefore still defaults to the grid decoder. Switching it on is one line and needs
  numbers that say it can.
- **The box is a different problem.** Reading a name and a strength off packaging needs real text recognition, which is
  a model and a download. That is not decided here; it will need its own ADR and its own measured numbers, and if it
  needs the owner's server the photo must be an explicit choice she makes per photo.

## ADR-014 — The voice assistant: the phone records, the family's own server listens, templates answer

The owner asked for it on 2027-01-02 in her own words: "Voice assistant if u could build it please do", and "Find open
sources that can help". It is for her mother: elderly, Egyptian Arabic first, iPhone 11 on iOS 27.3.1, using the app as
a Home Screen web app. This ADR records what the platform actually allows (checked that day), why the design is
server-side, what the model is and what it costs, and what the assistant is forbidden to say.

### What the platform actually does (verified 2027-01-02, sources at the end)
| Question | Answer | Source |
|---|---|---|
| Can a page call `getUserMedia` on iOS? | Yes, from iOS 13; Safari 27.3 supported | caniuse `stream`; firt.dev iOS PWA compatibility |
| Can a page record with `MediaRecorder`? | Yes, from iOS 14.5; Safari 27.3 supported. iOS records `audio/mp4`, not webm | caniuse `mediarecorder`; `voiceMime()` picks mp4 first |
| Does the microphone permission persist in a Home Screen web app? | **No.** It is granted for the current launch only; the prompt returns on every cold launch, Settings shows only Notifications for the web app, and there is no per-app camera/microphone toggle. Reproduced on iOS 27.0.1 in the comments | WebKit bug 327237 (reported 2026-10-12) |
| Anything else that bites? | After an in-app link sheet (`target=_blank`) is opened and dismissed, `getUserMedia` can reject instantly with `NotAllowedError` until the app is force-quit | WebKit bug 332895 (iOS 27.2.1) |
| Is `webkitSpeechRecognition` exposed? | Safari on iOS 14.5–27.3: partial, prefixed. Siri or Dictation must be enabled. The documented exclusion is **SafariViewController**, not Home Screen web apps | caniuse note 4 on `speech-recognition`; WebKit bug 225298 (RESOLVED LATER, "speech recognition service is not available" when Siri/Dictation is off) |
| Does it work inside a Home Screen web app specifically? | **Not established by any source I could read, either way.** firt.dev lists Web Speech Recognition from 14.5 without distinguishing standalone. This is a device test, in `OPEN_QUESTIONS.md` | — |

**Correction to ADR-012.** ADR-012 said Apple's recogniser is "not available in web apps added to the Home Screen" and
cited caniuse. The caniuse note actually says *SafariViewController*. The conclusion ADR-012 reached was still the
right one for this app, but one of its reasons was misread, and the misreading is corrected here rather than quietly
kept: the deciding reason is whose recogniser it is, not whether the API is exposed.

### Decision
The phone records at most 8 s and posts the clip to the family's own server; the server transcribes it, routes it into
a closed set of intents, and answers from what is already logged; the phone reads the answer out with the device's own
voice. Why not Apple's recogniser, even if it turns out to work in the installed app:

1. **Whose voice it is.** Recognition would be Siri's or Dictation's. Whether a sentence is transcribed on-device or in
   Apple's cloud is not something the page can choose, verify or promise, and the promise this app makes is that health
   data stays on the family phones and the owner's server (`SAFETY.md` §4). An elderly woman's voice in her home is the
   most sensitive audio this app would ever hold.
2. **It cannot be measured.** P3-0 requires a pass bar and an eval set before a model ships. A recogniser we do not run
   cannot be scored, cannot be pinned to a version, and can change under us with an OS update.
3. **No confidence, no dialect control, silent hangs.** `webkitSpeechRecognition` gives no usable confidence, no way to
   bias towards Egyptian Arabic, and there are reports of it producing no `onresult`, no `onerror` and no `onend`
   (bug 321436) — a dead button she cannot tell from a slow one.

### What is built
- **Phone** (`web/src/voice.js`, tile on the home screen): consent card in Arabic that says in one line where the
  recording goes; a note, once per launch, that iOS will ask for the microphone and that this is normal; one big
  record button that stops itself at 8 s (the same button stops it early); the transcript shown beside the answer so a
  mishearing is visible, not hidden; the answer spoken by `speechSynthesis` and re-readable with a button. A typed
  box does the same turn for a refused microphone. Nothing is stored on the phone and nothing is added to the service
  worker cache.
- **Server** (`backend/app/voice.py`, `backend/app/asr.py`, `POST /v1/voice/ask`, `GET /v1/voice/status`):
  faster-whisper on CTranslate2, `int8`, CPU, with `vad_filter` (Silero VAD, MIT) so silence and room noise never
  reach the decoder. The clip is written to a temporary file and deleted in the same request. No transcript is logged
  and nothing is written to the database.
- **Honest unavailability, four ways.** `GET /v1/voice/status` is asked before the microphone is ever requested. If the
  model is not installed, the feature is switched off (`CBM_VOICE=0`), the browser has no recorder, or there is no
  network, the screen says so in one line and the tile never prompts. This is the OPEN_QUESTIONS rule "the microphone
  must never be requested by a page that cannot use it", now enforced in code and tested.
- **Intents** (closed set, `voice.INTENTS`): next dose, today's doses, last reading, help, who, greeting, thanks,
  repeat, stop, medical question, urgent, unknown. Anything else gets «مش فاهمة قوي» with two example questions.

### Safety, restated for the voice path
- **It reads back; it never writes.** A spoken sentence cannot log a dose or a reading. Logging stays a tap on a
  screen, which is the human-in-the-loop rule in `SAFETY.md` §5 and the reason a misrecognition cannot become a record.
- **No advice, structurally.** Any sentence that asks the app to decide something clinical ("ينفع اخد", "كام حبة",
  "اوقف الدوا", a symptom, "اعمل ايه") is routed to `MEDICAL_QUESTION` and answered with: ask the doctor or pharmacist,
  and call her daughter if she feels unwell. An urgent sentence ("وقعت", "مش قادره اتكلم") is never answered with a
  dose time. `voice.is_safe_answer()` plus a test over every template enforces that no answer can contain a dose word,
  a strength or a unit.
- **Two confidence gates.** The recogniser's own confidence (mean `exp(avg_logprob)`, weighted by segment length) and
  the router's rule confidence. Below `CBM_VOICE_MIN_CONF` (default 0.55) or a weak rule match she gets the warm
  "I did not hear you" line, never a guess about the wrong dose.
- **No PHI leaves the family.** The clip goes to the owner's server over the same token-authenticated channel as
  everything else, and nowhere else. No analytics, no third party, no push payload ever carries it.

### Model and cost
- **Default engine:** `faster-whisper` (MIT) with `small` at `int8` (`CBM_ASR_MODEL`, `CBM_ASR_COMPUTE`). It is an
  **optional** dependency (`backend/requirements-voice.txt`), so the base image is unchanged and the feature is off
  until the owner installs it. Model weights are downloaded once on first use and cached.
- **Where it runs:** the backend is the owner's own PC/laptop through `docker-compose` (`DEPLOY_FREE.md` §2), CPU only,
  no GPU anywhere in this deployment. `small` int8 is a few hundred MB in RAM; `base` is the next step down and
  `medium`/`large-v3` need a machine this project does not have. **Not measured here:** how long an 8 s clip takes on
  the actual host. That is a one-line timing test on the day it is installed (`OPEN_QUESTIONS.md`).
- **Better Egyptian Arabic exists, and it is not free-as-in-OSI.** `ehabnegm/Midad` (CC-BY-4.0, 116M params, 73 MB
  4-bit ONNX, about 68× real time on 8 CPU threads) reports 11.6% / 18.6% / 23.0% WER on clean Egyptian speech, the
  Egyptian dev set and the Egyptian test set, against Whisper-large-v3's 16.9% / 21.9% / 24.8% on the same sets. It
  beats a model 13× its size on exactly her dialect and runs on a laptop CPU. `AGENTS.md` §2 requires OSI-approved
  licences for dependencies and CC-BY-4.0 is not one, so it is **not** the default and not shipped: it needs the
  owner's explicit decision (`OPEN_QUESTIONS.md`). The integration point is one class in `asr.py` behind the same
  `transcribe()` contract.
- **Text to speech stays on the phone.** `speechSynthesis` is already the app's read-aloud path, nothing leaves the
  phone, and iOS ships an Arabic voice. Piper (MIT, `ar_JO-kareem`, Jordanian MSA) is the server-side alternative if
  her phone turns out to have no Arabic voice; it is not built, because it adds a dependency and sends audio back over
  the network for no gain she can hear.

### Consequences
- The base Docker image and the free-tier constraint are untouched; enabling voice is one extra `pip install` and one
  model download, documented in `DEPLOY_FREE.md`.
- No existing screen changes. The home screen gains one tile; every new string is in `i18n.js`.
- The assistant answers about doses and readings, not about symptoms, and it says so when it cannot help. That is a
  smaller feature than a general assistant and a much safer one.

### Sources checked 2027-01-02
caniuse.com/mediarecorder and caniuse.com/stream (Safari/iOS 27.3 rows) · caniuse `speech-recognition` feature JSON,
note 4 (prefixed `webkitSpeechRecognition` from 14.1, Siri required, not available in SafariViewController) ·
bugs.webkit.org 327237, 332895, 225298, 321436 · firt.dev/notes/pwa-ios (Camera/Microphone 13.0, Media Recorder 14.5,
Web Speech Recognition 14.5) · huggingface.co/ehabnegm/Midad (model card: WER table, ONNX sizes, CPU speed,
CC-BY-4.0) · huggingface.co/NAMAA-Space/EgypTalk-ASR-v2 (NeMo, 200 h Egyptian, CC-BY-4.0) ·
github.com/snakers4/silero-vad (MIT) · huggingface.co/rhasspy/piper-voices `ar/` (MIT) ·
arXiv 2306.02902 (Whisper on Arabic dialects) · doi 10.3390/fi18110611 (compressed Egyptian RNN-T/CTC for a Raspberry Pi).

## ADR-016 — The chat: text first, the microphone as one more way in, and the server holding the guard rails

The family asked for a chat she can type into that can also search the web — «make it a text chat or a bot that can
search online too and the voice thingy is extra with it» — under four rules: answers come from her log; a general
question may be searched and the answer must say it searched and show the links it used; it must never give medical
advice, never answer a symptom or a dose question from the web, and never put anything about her mother's health in a
search query; and because search runs on the family's server, the question leaves the house, so the screen has to say
that plainly, in one line, before the first search. Search had to work without a paid key. The voice screen had to keep
working while this was built.

### Decision
- **A text box first, the microphone second.** `web/src/chat.js` is the screen; typing is the main path. The mic
  records at most 8 s with the same `recordClip()` the voice screen uses, and `POST /v1/voice/ask?mode=transcribe`
  returns the words only (`{heard, confidence, seconds, engine}`). Those words are then put in the box and asked as
  text, so both inputs go through one door and there is one place where a question is judged. The voice screen itself
  is untouched.
- **The server decides what may be asked; the screen does not get a vote.** `backend/app/chat.py` holds the rules and
  `POST /v1/assistant/chat` is the only way in. In order: an emergency word, then any health word, then a two-digit
  number, then one of her medication names — each refuses, and each refusal happens **before a query is built**, so
  there is no path on which a symptom, a dose or a reading reaches the search engine. Only what survives all four is
  searched. The query is the question itself and nothing else: no name, no age, no history, no context is appended.
- **The search route: SearXNG, self-hosted, no key, no account.** It is a metasearch front end (AGPL-3.0) that runs
  as one container beside the API, in the family's own `docker-compose.yml`, with its settings in `searxng/settings.yml`
  and a health check on `/healthz`. The API reaches it as `http://searxng:8080` (`CBM_SEARXNG_URL`); it is never
  published to a phone. **Cost:** RAM and CPU on the machine that already runs the API, and nothing per query — no
  subscription, no key, no rate plan. **One setting is load-bearing:** `json` must be in `search.formats`, or every
  API call is a 403, which is exactly why public SearXNG instances cannot be borrowed for this.
- **Offline is a first-class state, not an error.** `web/src/chat-logic.js` answers from the phone's own copy first:
  her next dose, today's progress, her last reading, all from IndexedDB, with no network and no server. The same
  refusals live there too (their word lists are generated from `chat.py`, so the two cannot drift), which means a
  medical question is refused even with the server unreachable — never answered from a stale local guess. Anything
  else says, in its own sentence, whether the network, the server or the search engine is the missing part.
- **Links are shown, and only `https`.** A search answer lists the links it used, each with its domain, opening in a
  new tab with `rel="noopener noreferrer"`. The server drops anything that is not `http(s)`; the screen checks again
  and renders nothing that is not `https`.
- **The one line, before the first search.** «سؤالك بيروح لسيرفر البيت. لو السؤال مش عن ماما، السؤال نفسه بيروح للنت
  عشان ندور عليه. مش بنبعت أي حاجة عن صحتها.» sits above the box on every visit, not behind a disclosure tap.

### Alternatives considered
- **A hosted search API** (Google Programmable Search, Bing, Brave): a key, a per-query price and a monthly cap, on a
  project whose whole point is running free on a family machine.
- **Scraping DuckDuckGo's HTML endpoint:** no key, but it is fragile by design and outside their terms.
- **A public SearXNG instance:** refuses `format=json` on purpose (403), which is the same wall.
- **Answering general questions from a model instead of the web:** no links, nothing to check, and the family asked
  for the links. It is also a much larger dependency than one container.
- **Judging the question on the phone:** the screen is the one place a determined tap can bypass; a guard that only
  runs in the browser is not a guard.

### Consequences
- `docker-compose.yml` gains a third service and `.env.example` two variables (`CBM_SEARXNG_URL`, `SEARXNG_SECRET`).
  With `CBM_SEARXNG_URL` empty the app runs exactly as before and the chat says search is unavailable.
- `GET /v1/assistant/status` reports `search_configured` and `search_available` (health is cached for 30 s), so the
  screen can say which part is missing instead of showing a control that does nothing.
- The chat reuses `voice.ask()`'s closed-set intents and Arabic templates, so there is still one set of answers about
  doses and readings, and the two surfaces cannot disagree. `مين` questions that are not about the assistant ("مين
  رئيس مصر") are treated as general questions rather than as "who are you".
- The home screen gains one wide tile above the voice tile. Every new string is in `i18n.js`; the shell cache moves to
  v14 and precaches `chat.js` and `chat-logic.js`.

### Not verified
- Arabic search quality through SearXNG from an Egyptian connection: which engines it can actually reach, and whether
  an Egyptian-Arabic question returns anything useful. Not measured here, and no engine list was tuned.
- Transcription of a *question* rather than a command: the voice accuracy figures are still Whisper's published Arabic
  numbers, not a measurement on this host (ADR-014), and a misheard question is now a search for the wrong thing.
- Nothing on her iPhone 11 (iOS 27.3.1): the microphone in the installed app, the links opening, the keyboard covering
  the box. Desktop Chrome only (OPEN_QUESTIONS).

### Sources checked 2027-01-02
docs.searxng.org/dev/search_api (`format=json`, `q`, `language`, `safesearch`) · docs.searxng.org/admin/settings
(`use_default_settings`, `server.limiter`, `server.secret_key`) · github.com/searxng/searxng (AGPL-3.0) ·
github.com/searxng/searxng/discussions/1789 (the `search.formats` snippet that turns the 403 into JSON) ·
hub.docker.com/r/searxng/searxng (`SEARXNG_BASE_URL`, `SEARXNG_SECRET`, `/healthz`).
