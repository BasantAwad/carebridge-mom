# Roadmap (one item = one small commit; follow AGENTS.md §4)

Status legend: ✅ done in scaffold · ⬜ todo

## Phase 0 — Baseline (this scaffold)
- ✅ Shared thresholds + golden vectors, Python + JS classifiers (29 golden vectors, both languages)
- ✅ FastAPI: auth (2 roles), idempotent sync, server-side severity, alerts, ack, SOS, medication review, schedules
- ✅ Missed-dose scheduler (no back-fill) + ntfy notifier (generic payloads)
- ✅ PWA: ar-EG RTL home (5 actions), due list with double-dose guard, BP/glucose entry, add-med (pending review), emergency, setup
- ✅ Outbox sync, service worker shell cache, CI, Pages workflow
- ✅ End-to-end smoke in desktop Chrome (patient + caregiver flows) via `tools/e2e_smoke.py`
- ⬜ Docker build + PWA on real iPhone/Samsung **not yet verified**

## Phase 1 — Make it usable daily (MUST precede real use)
- ✅ **P1-1 Web Push reminders** implemented (VAPID, pywebpush API checked against the installed library, T+0/T+15, no stale reminders, no PHI) · ⬜ delivery to a real installed iPhone PWA / Android Chrome **not yet verified** — do this before relying on it
- ✅ **P1-2 Caregiver screens** (role from token): alerts + ack, approve/reject, add medication, add schedule, sign-off warning, doctor summary · ✅ enable/disable schedule · ✅ edit time/grace/days-of-week
- ✅ **P1-3 Glucose context required**
- ✅ **P1-4 Pull dose logs** (last 3 days) into the guard
- ✅ **P1-5 Refill countdown** (decrement on TAKEN, one LOW_STOCK alert, reset when stock edited)
- ✅ **P1-6 Rejected-events**: patient warning + shared list screen with Arabic reasons and clear (caregiver too)
- ✅ **P1-7 Polling fallback** (60 s while app is open) · note: a closed PWA cannot poll; caregiver relies on ntfy push
- ✅ **P1-8 Backups**: `tools/backup.py` (tested) + cron/restore notes in its docstring
- ✅ **UI redesign** (themes, accents, text sizes, greeting, progress ring, celebration, empty states) — see docs/DESIGN.md · ⬜ test on real phones at the 3 text sizes
- ✅ **P1-10 Dose alarm** — rings (siren + vibration + full-screen screen) when a dose's time arrives and that dose is not logged; stops on log or dismiss; Web Push at T+0 opens the dose screen when the app is closed; permission asked in Arabic once she has a dose time; platform limits documented in the README (ADR-008) · ⬜ **not yet verified on a real iPhone or Samsung** (silent switch, notification sound, battery optimisation)
- ✅ **P1-9 Real icons** committed in `web/icons/` (own artwork, `tools/make_icons.py`); screenshots in docs/screenshots · ⬜ check how they look on a real home screen
- ✅ **P1-11 Morning line** — one warm Egyptian-Arabic sentence a day from her daughter: 12:00 local (her family's choice), stepped clear of every dose reminder, 12-line shuffled bank that never repeats twice in a row, the same words on the server and on the phone (`shared/greetings.json` + `shared/greeting_vectors.json`), and off for good from المظهر → «رسالة الصبح» (ADR-009) · ⬜ **not yet seen on her iPhone** (sound, silent switch, notification grouping)
- ✅ **P1-12 The red button dials** — the emergency tile is a `<a href="tel:">` to the caregiver number, never committed: typed once in الإعدادات on her phone, or written in at deploy time from an optional `CAREGIVER_PHONE` secret; a red warning card and a tile that opens Settings when no number is set; SOS is its own tile (ADR-010) · ⬜ **not yet verified on her iPhone**: does the installed Home Screen app open the dialer
- ✅ **P1-13 A photo on a reading or a medication** — `capture="environment"` opens the camera directly, the picture is downscaled, stored on the phone with the record, thumbnail → big, retake, remove; no OCR (ADR-011) · ⬜ not verified on her iPhone (camera in the installed app, photo storage surviving)
- ✅ **P1-14 The voice tile removed** — the recogniser available to a page is the system's, and the privacy promise decides it (ADR-012; the platform claim in that ADR is corrected in ADR-014) · superseded by **P3-2**, which brings it back through the owner's server
- ✅ **Extras added**: stale-phone alert (dead-man's switch), read-aloud via device TTS (`speechSynthesis`), tap chime + vibration, printable doctor summary, `/v1/summary` with 14-vs-14 trajectory (heuristic)
- ✅ **P1-15 Build stamp + «تحديث التطبيق»** — الإعدادات → حالة التطبيق shows the commit and build time the deploy wrote (never a typed string) and offers a button that drops the cached shell and reloads; the deploy stamps `sw.js` so a new shell installs on its own (ADR-013) · ⬜ not yet pressed on her iPhone
- ✅ **P1-16 A camera tile on the home screen** — «صوّر القياس» opens the camera on the tap itself and lands on the reading form with the photo attached; nothing is guessed from the picture (ADR-015) · ⬜ not yet tapped on her iPhone
- ✅ **P1-17 The reading boxes** — an empty box says which one is empty instead of «القراءة دي مش منطقية», and an Arabic keypad's ٠-٩ are read as digits (`web/src/reading-input.js`, tested) (ADR-015)

## Phase 2 — Safety depth
- ✅ Catalog **search engine** (Arabic/English, normalised, ranked) + add-med suggestions · ⬜ Arabizi · ⬜ real catalog data (`shared/drug_catalog.seed.json` ships empty; needs `source`+`retrieved_on`+verified licence)
- ✅ Interaction **engine** (only reviewed rules fire; duplicate-ingredient check; INTERACTION_WARNING alert) · ⬜ real rules (`shared/interaction_rules.json` ships empty; pharmacist must fill)
- ✅ Doctor summary printable view (browser print → PDF) · ⬜ polish layout with real patient data
- ✅ Analytics: 30-day BP and glucose line charts (inline SVG, threshold reference lines) + adherence-by-part-of-day bars (numbers shown, not colour-only) · ✅ 7/14/30-day switch · ✅ 14-vs-14 trajectory
- ✅ Threshold override file with validation (`CBM_THRESHOLDS_PATH`), served at `/v1/thresholds` and used by the app (cached; bundled fallback) · ✅ daily WARNING digest · ✅ unacknowledged-CRITICAL escalation · ✅ rate limiting · ✅ encrypted backups · ✅ neutral "is the number correct?" confirm before saving a CRITICAL reading (no clinical advice: that needs the physician, SAFETY §2.5)
- ✅ Diagnostics screen (server reachable, role, last sync, outbox, rejected, push, threshold review state) · ⬜ audit log viewer

## Phase 3 — Optional AI (only after P3-0 passes)
- ✅ **Online medicine lookup** (server downloads/caches the CC0 `karem505/egyptian-drug-database` CSV; search-as-you-type in both add-medication screens; caregiver "same ingredient + same strength" list; prices dropped; Arabic names flagged as transliterations; silent fallback to free text when offline) · ✅ `tools/seed_medications.py` loads an initial list from a git-ignored local file (no schedules)
- ✅ **P3-0 scoring harness** (`tools/eval_ocr.py`, tested; reports exact-match, abstain rate and *confident-error* rate, fails on any confident error by default; label template in `docs/eval/`) · ⬜ **P3-0 data**: ≥ 30 real photos (prescriptions, Omron M2 LCD, GLM-74 LCD) + ≥ 30 Egyptian-Arabic voice clips with ground truth; define pass bars (e.g. LCD digits exact-match ≥ 95% after HITL) *before* choosing models.
- 🔶 **P3-1 meter display reader** — seven-segment decoder on the phone (`web/src/vision/`), panel finding, field
  assignment by the form's kind, abstention below 0.85, harness in `tools/vision/`. Measured 2027-01-02: 3/3 exact on
  clean displays, 9/20 on mild simulated captures (all five glucose meters exact, no wrong numbers in any set), 2/40 on
  heavy ones, 0/4 on real photographs (see `docs/eval/README.md`).
  **Not wired into the reading screen and not to be wired in until it reads real photos.** ✅ the family's own photos
  are now the test set (`docs/eval/mom-meters/`, 8 real photographs, labels committed with the family's permission):
  measured 2027-01-02, **0 of 8 read, 8 abstained, 0 wrong numbers** - it abstains on every photo that does show a
  number, so it is safe and still useless on real captures. ✅ **the reading stage was replaced with a learned digit
  classifier** (ADR-013 amended): synthetic glyph cells with the family's photographs' light, a 16x24 patch MLP with
  an unsure class, weights as JSON, wired behind `--reader learned` · measured 2027-01-02: **1 of 8 read and it was
  wrong (61 for 10)**, so it is built and **not switched on**; `readDisplay()` still defaults to the grid decoder. ⬜ make it read them: locate the glass rather than the
  largest smooth rectangle, straighten the tilt, mask by local contrast inside the panel, and fit the cell grid to the
  meter's own glyphs. ADR-013.
- ⬜ Medication box reader (name + strength) — needs real text recognition; own ADR, own measured numbers, and an
  explicit per-photo choice if it has to leave the phone.
- ✅ **P3-2 Voice assistant** (2027-01-02, ADR-014) — the phone records at most 8 s (`web/src/voice.js`), the owner's
  server transcribes it (faster-whisper int8 on CPU + Silero VAD, `backend/app/asr.py`) and answers from what is
  already logged through a closed-set intent router and fixed Arabic templates (`backend/app/voice.py`), and the
  device's own voice reads the answer out. It reads back and never writes; clinical questions go to the doctor line;
  two confidence gates turn an unsure hearing into "I did not hear you". The consent line says where the recording
  goes before the first tap, and `GET /v1/voice/status` keeps the microphone prompt away from a page that cannot use
  it. Tests: 52 backend, 14 web. ⬜ **not verified on her iPhone 11**: whether the recorder and the microphone prompt
  behave in the installed app (OPEN_QUESTIONS) · ⬜ **not measured**: how long a clip takes on the actual host ·
  ⬜ **owner decision**: the Egyptian-specific model (`ehabnegm/Midad`, CC-BY-4.0, 11.6% WER on clean Egyptian speech
  against Whisper-large-v3's 16.9%) is not OSI-licensed and is therefore not the default; the integration point is one
  class in `asr.py`. Piper TTS is documented as the alternative to the phone's own voice and not built.
- ✅ **P3-3 The chat** (2027-01-02, ADR-016) — a text box on the home screen with the microphone beside it as one
  more way in (`web/src/chat.js`); a spoken question is transcribed by the voice endpoint's `?mode=transcribe` and then
  asked as text, so both inputs share one path. The server holds the guard rails (`backend/app/chat.py`,
  `POST /v1/assistant/chat`): emergency, health word, two-digit number, medication name — refused before a query is
  built, so nothing about her health can leave the house. A general question is searched on a self-hosted SearXNG
  (`docker-compose.yml`, `searxng/settings.yml`, `CBM_SEARXNG_URL`; no key, no account, no per-query cost) and the
  answer says it searched and lists the `https` links it used. Her next dose and last reading are answered from the
  phone's own copy with no network at all (`web/src/chat-logic.js`). The one-line notice about what leaves the house
  sits above the box. Tests: 24 backend, 13 web. ⬜ **not verified on her iPhone 11**: the microphone in the installed
  app, links opening, the keyboard over the box · ⬜ **not measured**: Arabic search quality through SearXNG from an
  Egyptian connection, and a *question* being transcribed as accurately as a command.
- ⬜ LLM only for intent classification into a closed set of tools; response text from templates

## Phase 4 — Only if PWA limits hurt
- ⬜ Capacitor Android wrapper (APK sideload over USB, exact alarms) for mom's phone if she uses Android
- ⬜ Revisit iOS options only if a free path exists
