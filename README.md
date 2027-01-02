# CareBridge Mom — رعاية ماما

A free, offline-first medication and vitals companion for an elderly parent and the family member looking after her. It installs on iPhone and Android as a PWA: no app store, no account, no fees.

**Live:** https://basantawad.github.io/carebridge-mom/

I built it for my mother. She is Egyptian, she reads Arabic, and she is not going to learn a new app at 60. So the interface is Arabic-first and right-to-left, the text scales up to an extra-large size, and every button is one tap.

> Not a medical device. The thresholds shipped with it are unreviewed defaults until a doctor signs them off. See `docs/SAFETY.md`.

## What it does

- **Due medications**, with a double-dose guard so a second tap cannot log a dose twice, and a **dose alarm** that rings when a dose's time arrives and it is not logged (see below).
- **Blood pressure and glucose** entry, with server-side severity so the phone cannot decide alone what counts as dangerous.
- **A red button that actually dials.** The emergency tile is a real `tel:` link to her daughter's number, so one tap opens the phone's own dialer with the number in it: no app in between, nothing to copy. The number is not in this repository: it is typed once in الإعدادات on her phone, where it persists (a deploy can also write it in from an optional `CAREGIVER_PHONE` secret). With no number set, the home screen says so in red and the tile opens Settings instead of dialling nothing.
- **SOS**, its own separate action beside it: one tap, straight to the caregiver through the server. It only says it was delivered when the server answered; with no connection it tells her to call instead.
- **A photo with a reading or a medication** (optional): the camera opens directly, the picture is stored with that record as a small thumbnail she can tap to see bigger, retake or remove. It stays on her phone: it is never uploaded, and nothing is read out of it (no OCR).
- **A camera tile on the home screen** («صوّر القياس»), beside «تسجيل قياس»: the tap opens the camera, the picture lands on the reading form already attached, and she types what the meter shows. Digits typed on an Arabic keypad (٠-٩) are read as numbers, and a box left empty says which box it is instead of calling the reading impossible.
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

## The red button, the camera, and the voice assistant

**The call.** `tel:` from an `<a href>`, not a button that runs JavaScript: iOS opens the Phone app from the link
itself, in Safari and in the installed Home Screen app. iOS asks its own "call this number?" first, which is the
phone's confirmation, not the app's. The number never lives in this repository: it is typed once in الإعدادات on her
phone and kept there, so it is not in git and nobody has to remember it. Whoever deploys can set the optional
`CAREGIVER_PHONE` repository secret and the build writes it in instead, so it does not have to be typed at all. With
no number, the home screen shows a red warning above everything else and the tile opens Settings rather than
pretending to dial. SOS is deliberately a different tile: it
reaches her daughter through the server and never pretends a call happened.

**The camera.** `<input type="file" accept="image/*" capture="environment">` opens the camera app directly on iOS,
including in the installed Home Screen app; «من الصور» beside it is a plain input for a picture she already has. The
picture is re-encoded to a JPEG with a 1280 px long edge (a 4 MB camera photo becomes ~150 KB) and stored in
IndexedDB under the reading or the medication it belongs to. **Nothing leaves the phone:** it is not in the sync
outbox, not in a push, not on the server, and the doctor summary cannot show it, so show the phone at the appointment.
The app never reads a number or a drug name out of a picture: the value is always the one she typed.

**The voice assistant.** «اسأل بصوتك» on the home screen: she taps once, says a sentence, and hears the answer. It
answers three things, from what is already logged: when the next dose is, how many doses are left today, and what the
last reading was. It never gives advice, never suggests a dose, and never records anything: a question about what to
take is answered with "ask the doctor", and an urgent sentence with "call your daughter or the doctor".

- **Where the recording goes.** The phone records at most 8 seconds and sends the clip to the family's own server, which
  turns it into text and throws the clip away in the same request. Nothing is stored on the phone, nothing goes to
  Apple, Google or any other third party, and the screen says all of this in one Arabic line before the first tap.
- **It needs the server switched on.** Transcription is an optional extra on the backend (a few hundred MB of model).
  If it is not installed, or the phone is offline, the tile says so and never asks for the microphone — the app tells
  her "the assistant is not switched on" instead of opening a microphone that cannot be used.
- **If it does not understand her, it says so.** Two confidence gates, one from the recogniser and one from the intent
  router; below either, she gets «مش سامعتك كويس» and an offer to try again, never a guess about the wrong dose. The
  transcript is shown next to the answer, so a mishearing is visible instead of silent.
- **Why not Apple's own speech recognition.** It would be Siri's recogniser, and whether a sentence is transcribed on
  the phone or in Apple's cloud is not something the app can control or promise. This app's promise is that health data
  stays on the family phones and their own server. See `docs/DECISIONS.md` ADR-014, which also corrects a platform
  claim made in ADR-012.

**A note on the microphone prompt.** On iOS a Home Screen web app asks for the microphone again on every launch, and
there is no per-app setting to keep it (WebKit bug 327237). The app explains that in one line the first time she
records in a session, so the prompt does not look like a fault. If the prompt is refused, the screen tells her to
close and reopen the app, and a typed box does the same job without the microphone.

## The chat

A text box on the home screen («اسألي»), with the microphone beside it as one more way to put a question in. Typing is
the main path; a spoken question is transcribed and then asked as text, so both inputs go through one door.

- **Her own log comes first.** Her next dose, today's progress, her last reading. These are answered from the phone's
  own copy, so they keep working with no network and no server at all.
- **A general question is searched**, on the family's own server, and the reply says it searched and lists the links
  it used with their domains. Only `https` links are ever shown.

It will not give medical advice, answer a symptom or a dose question, or read a number out of a question.
`backend/app/chat.py` refuses those before a search query is built — the screen gets no vote — and the refusal happens
before anything leaves the house. Nothing about her mother's health is ever in a query: the guard refuses anything
carrying a health word, a medication name or a two-digit number, and the query is the question and nothing else.

**The question leaves the house.** The chat says so in one line, above the box, before the first search. The search
engine is SearXNG in the family's own `docker-compose.yml` (`docs/DEPLOY_FREE.md`): no account, no key, no per-query
cost, one container, reachable only from the API. With no search configured the chat says so and everything else keeps
working. No network, no server, no engine: each is its own sentence, and it never shows a dead box.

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

The chat's web search is optional: `docker compose up -d searxng` with `SEARXNG_SECRET` set in `.env` (`docs/DEPLOY_FREE.md`). Without it, or with `CBM_SEARXNG_URL` empty, the chat answers from the log and says search is unavailable.

## Status

Working and tested: the Arabic RTL PWA, medication scheduling with the double-dose guard, the dose alarm (local siren while open, Web Push while closed), the morning line, BP and glucose entry, the one-tap call and the separate SOS, a photo on a reading or a medication (kept on the phone), the voice assistant (record on the phone, transcribe on the family's server, answers from the log only), the chat (text first, the mic beside it, answers from the log offline and a guarded web search through a self-hosted SearXNG), offline outbox sync, the FastAPI backend with server-side severity and missed-dose detection, caregiver screens, Web Push, refill and stale-phone alerts, the printable summary, and backups. 371 tests (173 backend, 198 web), plus a real-Chrome end-to-end smoke test.

Not done: the drug catalog and interaction rules, OCR, and testing on a real iPhone and a real Samsung. The voice assistant is built and tested but needs its speech model installed on the server (it says so until then) and has never heard her voice: its accuracy on this deployment is Whisper's published Arabic figures, not a measurement of ours, because the labelled Egyptian-Arabic eval set still does not exist. The alarm, the morning line and the assistant are verified in code and in tests, **not yet on her actual phones**: see `docs/OPEN_QUESTIONS.md`. `docs/ROADMAP.md` has the order.

## Docs, in reading order

`AI_PROGRESS.md` (status and decisions) → `AGENTS.md` (rules for anyone working in the repo) → `docs/SRAD.md` (requirements and architecture) → `docs/DESIGN.md` → `docs/DECISIONS.md` → `docs/SAFETY.md` → `docs/ROADMAP.md` → `docs/DEPLOY_FREE.md` → `docs/OPEN_QUESTIONS.md`

## Which build is this phone running?

الإعدادات → حالة التطبيق shows the commit and the build time the phone is actually running, and the app logs the same
line to the console once on start. If a change is not showing up, «تحديث التطبيق» on that screen drops the cached copy
of the app, reloads, and keeps her readings, doses, photos and settings. It needs a connection, because it deletes the
offline copy first. A phone whose build is older than that button has to be cleared once by hand.

## Licence

MIT.
