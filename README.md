# CareBridge Mom — رعاية ماما

A free, offline-first medication and vitals companion for an elderly parent and the family member looking after her. It installs on iPhone and Android as a PWA: no app store, no account, no fees.

**Live:** https://basantawad.github.io/carebridge-mom/

I built it for my mother. She is Egyptian, she reads Arabic, and she is not going to learn a new app at 60. So the interface is Arabic-first and right-to-left, the text scales up to an extra-large size, and every button is one tap.

> Not a medical device. The thresholds shipped with it are unreviewed defaults until a doctor signs them off. See `docs/SAFETY.md`.

## What it does

- **Due medications**, with a double-dose guard so a second tap cannot log a dose twice.
- **Blood pressure and glucose** entry, with server-side severity so the phone cannot decide alone what counts as dangerous.
- **SOS**, one button, straight to the caregiver. It only says it was delivered when the server answered; with no connection it tells her to call instead.
- **Offline first.** Doses and readings work with no connection and queue until the phone is back. The caregiver screens need a connection and say so rather than showing an empty alert list.
- **Caregiver screens**, push reminders, refill alerts, and an alert when the phone goes quiet.
- **Reading history** for both roles, so an alert saying "open the app to review the reading" leads somewhere.
- **A printable summary** to take to the doctor.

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
cp shared/thresholds.default.json web/
cd web
npm test
python3 -m http.server 5173
```

Open `http://localhost:5173`, then Settings, point the server at `http://localhost:8000` with token `p`. Set `CBM_CORS_ORIGINS=http://localhost:5173` on the backend.

## Status

Working and tested: the Arabic RTL PWA, medication scheduling with the double-dose guard, BP and glucose entry, SOS, offline outbox sync, the FastAPI backend with server-side severity and missed-dose detection, caregiver screens, Web Push, refill and stale-phone alerts, the printable summary, and backups. 157 tests (78 backend, 79 web), plus a real-Chrome end-to-end smoke test. CI and the Pages deploy are green.

Not done: the drug catalog and interaction rules, the voice and photo features, and testing on a real iPhone and a real Samsung. `docs/ROADMAP.md` has the order.

## Docs, in reading order

`AI_PROGRESS.md` (status and decisions) → `AGENTS.md` (rules for anyone working in the repo) → `docs/SRAD.md` (requirements and architecture) → `docs/DESIGN.md` → `docs/DECISIONS.md` → `docs/SAFETY.md` → `docs/ROADMAP.md` → `docs/DEPLOY_FREE.md` → `docs/OPEN_QUESTIONS.md`

## Licence

MIT.
