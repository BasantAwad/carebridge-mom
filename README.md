# CareBridge Mom — رعاية ماما

A free, offline-first medication and vitals companion for an elderly parent and the family member looking after her. It installs on iPhone and Android as a PWA: no app store, no account, no fees.

**Live:** https://basantawad.github.io/carebridge-mom/

I built it for my mother. She is Egyptian, she reads Arabic, and she is not going to learn a new app at 60. So the interface is Arabic-first and right-to-left, the text scales up to an extra-large size, and every button is one tap.

> Not a medical device. The thresholds shipped with it are unreviewed defaults until a doctor signs them off. See `docs/SAFETY.md`.

## What it does

- **Due medications**, with a double-dose guard so a second tap cannot log a dose twice, and a **dose alarm** that rings when a dose's time arrives and it is not logged (see below).
- **Blood pressure and glucose** entry, with server-side severity so the phone cannot decide alone what counts as dangerous.
- **A red button that actually dials.** The emergency tile is a real `tel:` link to her daughter's number, so one tap opens the phone's own dialer with the number in it: no app in between, nothing to copy. The number is not in this repository: the deploy writes it in from the `CAREGIVER_PHONE` secret, and الإعدادات changes it on the phone. With no number set, the home screen says so in red and the tile opens Settings instead of dialling nothing.
- **SOS**, its own separate action beside it: one tap, straight to the caregiver through the server. It only says it was delivered when the server answered; with no connection it tells her to call instead.
- **A photo with a reading or a medication** (optional): the camera opens directly, the picture is stored with that record as a small thumbnail she can tap to see bigger, retake or remove. It stays on her phone: it is never uploaded, and nothing is read out of it (no OCR).
- **Offline first.** Doses and readings work with no connection and queue until the phone is back. The caregiver screens need a connection and say so rather than showing an empty alert list.
- **Caregiver screens**, push reminders, refill alerts, and an alert when the phone goes quiet.
- **Reading history** for both roles, so an alert saying "open the app to review the reading" leads somewhere.
- **A printable summary** to take to the doctor.
- **One warm line in the morning** from her daughter, in Egyptian Arabic, once a day, that she can switch off for good (see below).

## Alarms: what actually rings where

A browser cannot ring a phone the way a native app can, so here is exactly what the alarm does on each platform
instead of a promise it cannot keep.

**App open, any platform.** At the dose time, if that dose is not logged, the phone plays a two-tone siren, vibrates
where the platform allows it, and covers the screen with the alarm in the danger colour. Two buttons only:
«خدت الدوا» records the dose, «اسكت دلوقتي» stops the sound and records nothing. It also stops by itself if the dose
gets logged somewhere else (the caregiver's phone, another tab). A dose already recorded never rings. Sound needs one
real tap on the app after it loads, because browsers block audio until then; after that tap the sound stays unlocked
for the rest of the session.

**App closed.** The server sends a Web Push at the dose time and the payload opens the dose screen. That notification
is the phone's own, and it behaves like every other notification on that phone:

| | App open | App closed / phone locked |
|---|---|---|
| **Android**, Chrome, installed | siren, vibration, full-screen alarm | notification with the system sound and vibration, kept on screen; tapping it opens the alarm screen, which then rings |
| **iPhone**, installed to the Home Screen (iOS 16.4+) | siren, full-screen alarm (no vibration: iOS gives the web no vibration API) | notification with the default iOS sound; **the silent switch and Focus mute it**; tapping it opens the app and the alarm rings |
| **Desktop browser** | siren, full-screen alarm | system notification, while the browser is running |

What no PWA can do on any platform: choose the notification sound (the phone plays its own), override silent mode or
Do Not Disturb, ring while the phone is off, or guarantee the exact second (background tabs are throttled, so an alarm
can land up to about a minute late).

What the app does about that gap: the server marks an unlogged dose `MISSED` and alerts the caregiver, the due list is
always on the home screen, and the alarm rings when she reopens the app if the dose is still inside the 30-minute ring
window. Older doses show as overdue rather than ringing.

## The red button, the camera, and the voice tile that is not there

**The call.** `tel:` from an `<a href>`, not a button that runs JavaScript: iOS opens the Phone app from the link
itself, in Safari and in the installed Home Screen app. iOS asks its own "call this number?" first, which is the
phone's confirmation, not the app's. The number never lives in this repository: the Pages deploy writes
`web/config.json` from the `CAREGIVER_PHONE` secret and **refuses to deploy without it**, so her mother never types it
and it is not in git. الإعدادات shows it, changes it on the phone, and puts the deploy default back. If a build runs
with no number at all (a local server, a fork, a secret removed later), the home screen shows a red warning above
everything else and the tile opens Settings rather than pretending to dial. SOS is deliberately a different tile: it
reaches her daughter through the server and never pretends a call happened.

**The camera.** `<input type="file" accept="image/*" capture="environment">` opens the camera app directly on iOS,
including in the installed Home Screen app; «من الصور» beside it is a plain input for a picture she already has. The
picture is re-encoded to a JPEG with a 1280 px long edge (a 4 MB camera photo becomes ~150 KB) and stored in
IndexedDB under the reading or the medication it belongs to. **Nothing leaves the phone:** it is not in the sync
outbox, not in a push, not on the server, and the doctor summary cannot show it, so show the phone at the appointment.
The app never reads a number or a drug name out of a picture: the value is always the one she typed.

**The voice tile is gone.** The home screen used to show «اسأل المساعد الصوتي» with «قريبًا» on it. It was removed
rather than shipped as a button that does nothing, because on her iPhone there is no honest way to do it: Apple's own
tracker still lists speech recognition as unavailable in web apps added to the Home Screen (WebKit bug 225298,
resolved LATER), Safari needs Siri or Dictation enabled for the API to exist at all, an installed app asks for the
microphone again on every cold launch, and where it does start it can hang with no result and no error (bug 321436).
Recognition would also be the system's, not the app's: the app cannot promise an elderly woman's voice stays on the
phone, and that promise is the whole point. The compliant path is the Phase 3 self-hosted transcription on the
owner's PC, which needs a labelled Egyptian-Arabic eval set that does not exist yet. See `docs/DECISIONS.md` ADR-012.

## The morning line

Once a day, at her morning hour, her phone gets one short Egyptian-Arabic line from her daughter: «صباح الفل يا ست الكل»,
«وحشاني يا ماما», that register. It is a note, not a reminder: no question, no button, no value, no drug name, and
nothing the app expects her to answer.

- **Her hour, and never on top of a dose.** The push starts at 12:00 her time, the hour her family picked for her,
  and steps later in 20-minute steps (never past 13:00) until it is 40 minutes clear of every dose reminder that day.
  If that window has no room, the day is skipped rather than stacked on a reminder.
- **Once a day at most.** One push a day, marked as sent before it goes out. If her phone has already opened the
  app that morning the line is on the home screen already, so no push is sent.
- **It changes.** The bank is 12 lines in `shared/greetings.json`. A shuffled bag plays each line once before any
  comes back, and the seam between two bags is fixed so the same line never lands twice in a row. The server and the
  phone run the same rotation over the same file, so the notification and the home screen always show the same words.
- **Off means off.** Settings → المظهر → «رسالة الصبح» → «مش عايزاها». The line goes at once, the service worker stops
  showing a pushed one (it reads the same switch from a cache entry, so this works with no connection), and the choice
  is queued for the server, which stops sending. Nothing turns it back on but her tap.

On an iPhone the pushed line behaves like any other notification, which means: it arrives only when رعاية ماما is
installed to the Home Screen, iOS plays the app's own notification sound, the silent switch and Focus mute it, and a
web page gets no vibration API. So the payload asks for none of that: no `tag`, no `renotify`, no
`requireInteraction`, no `vibrate`. With the app open, the line simply sits under the greeting on the home screen, and
it disappears in the afternoon.

## Architecture

```
web/       PWA, no build step: vanilla JS, RTL Arabic, installable
backend/   FastAPI: severity rules, alerts, missed-dose detection, push
shared/    thresholds and golden test vectors, used by both sides
tools/     backup, seeding, OCR evaluation, icon generation
docs/      requirements, design, decisions, safety, roadmap
```

The thresholds live in `shared/` and are loaded by both the phone and the server, so the two can never disagree about what a reading means.

## Running it

```bash
# backend
cd backend
pip install -r requirements-dev.txt
python -m pytest -q
CBM_PATIENT_TOKEN=p CBM_CAREGIVER_TOKEN=c CBM_DB_PATH=../data/dev.sqlite3 \
  uvicorn app.main:app_factory --factory --reload

# web, second terminal
cp shared/thresholds.default.json shared/greetings.json web/
cd web
npm test
python3 -m http.server 5173
```

Open `http://localhost:5173`, then Settings, point the server at `http://localhost:8000` with token `p`. Set `CBM_CORS_ORIGINS=http://localhost:5173` on the backend.

## Status

Working and tested: the Arabic RTL PWA, medication scheduling with the double-dose guard, the dose alarm (local siren while open, Web Push while closed), the morning line, BP and glucose entry, the one-tap call and the separate SOS, a photo on a reading or a medication (kept on the phone), offline outbox sync, the FastAPI backend with server-side severity and missed-dose detection, caregiver screens, Web Push, refill and stale-phone alerts, the printable summary, and backups. 215 tests (97 backend, 118 web), plus a real-Chrome end-to-end smoke test. CI and the Pages deploy are green.

Not done: the drug catalog and interaction rules, voice input (removed on purpose, ADR-012), OCR, and testing on a real iPhone and a real Samsung. The alarm and the morning line are verified in code and in tests, **not yet on her actual phones**: see `docs/OPEN_QUESTIONS.md`. `docs/ROADMAP.md` has the order.

## Docs, in reading order

`AI_PROGRESS.md` (status and decisions) → `AGENTS.md` (rules for anyone working in the repo) → `docs/SRAD.md` (requirements and architecture) → `docs/DESIGN.md` → `docs/DECISIONS.md` → `docs/SAFETY.md` → `docs/ROADMAP.md` → `docs/DEPLOY_FREE.md` → `docs/OPEN_QUESTIONS.md`

## Licence

MIT.
