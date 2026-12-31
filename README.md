# CareBridge Mom — رعاية ماما

Free, open-source, offline-first **Egyptian-Arabic medication & vitals companion** for an elderly patient and her caregiver.
Installable on **iPhone and Android/Samsung** as a PWA — no app store, no fees.

> ⚠️ Not a medical device. Thresholds are **unreviewed defaults** until a physician signs them off (`docs/SAFETY.md`).

![Home](docs/screenshots/home-light.png) ![Dark, extra-large text](docs/screenshots/home-dark-xlarge.png) ![Appearance](docs/screenshots/appearance.png)

## Status
Baseline scaffold. Working: Arabic RTL PWA (due meds + double-dose guard, BP/glucose entry, SOS, add-OTC-pending-review, offline outbox sync), FastAPI backend (server-side severity, alerts, missed-dose detector, ntfy push), 134 passing tests (60 backend + 74 web) + a real-Chrome end-to-end smoke test.
Also: caregiver screens, Web Push reminders, refill alerts, stale-phone alert, printable doctor summary, backups. Not yet done/verified: drug catalog + interaction rules, AI features (voice/photo), Docker + real iPhone/Samsung testing. See `docs/ROADMAP.md`.

## Quick start (dev)
```bash
# backend
cd backend && pip install -r requirements-dev.txt && python -m pytest -q
CBM_PATIENT_TOKEN=p CBM_CAREGIVER_TOKEN=c CBM_DB_PATH=../data/dev.sqlite3 uvicorn app.main:app_factory --factory --reload
# web (no build step)
cp ../shared/thresholds.default.json ../web/ && cd ../web && npm test && python3 -m http.server 5173
```
Open `http://localhost:5173`, Settings → server `http://localhost:8000`, token `p`. (CORS: set `CBM_CORS_ORIGINS=http://localhost:5173`.)

## Docs (read in this order)
0. `AI_PROGRESS.md` — current status, decisions, what is verified, next steps
1. `AGENTS.md` — strict rules for any AI working here
2. `docs/SRAD.md` — requirements & architecture v3
3. `docs/DESIGN.md` — UI/UX system (read before touching the UI)
3. `docs/DECISIONS.md` — why PWA, why free stack
4. `docs/SAFETY.md` — clinical rules & open medical questions
5. `docs/ROADMAP.md` — next tasks with acceptance criteria
6. `docs/DEPLOY_FREE.md` — hosting + installing on the phones
7. `docs/OPEN_QUESTIONS.md`

## Layout
`shared/` thresholds + golden vectors · `backend/` FastAPI · `web/` PWA · `tools/` · `docs/` · `.github/` CI + Pages

License: MIT
