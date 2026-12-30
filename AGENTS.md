# AGENTS.md — Strict rules for ANY AI/coding agent working in this repo

This file is binding. Read it fully before changing anything. If a rule conflicts with a user request, STOP and ask.
This project handles **a real elderly patient's medication and vital-sign data**. A wrong guess can hurt someone.

## 0. Prime directive
**Never guess. Never invent. When unsure, write `TODO(verify): <question>` and add the question to `docs/OPEN_QUESTIONS.md`, then stop that sub-task.**

## 1. Source-of-truth order (higher wins)
1. `docs/SAFETY.md` and `shared/thresholds.default.json` + `shared/threshold_vectors.json` (clinical behaviour)
2. `docs/DECISIONS.md` (ADRs — architecture, stack, free-only policy)
3. `docs/SRAD.md` (requirements)
4. `docs/ROADMAP.md` (what to build next, with acceptance criteria)
5. Existing code and tests
6. Your own knowledge — **lowest**. Anything from memory about drugs, doses, APIs, package versions or URLs is unverified until confirmed from a primary source and recorded in the repo.

## 2. Absolute prohibitions
- **No LLM/AI in the alert, threshold, double-dose, scheduling, or interaction-decision path.** Those are deterministic code only. AI (Phase 3) may only *read* data via whitelisted tools and *speak* pre-approved templates.
- **No medical advice generation.** No dosing, diagnosis, "you should take/stop X". Hard-coded Arabic strings live in `web/src/i18n.js` and `backend/app/services.py::ALERT_TEXT` and need physician approval to change.
- **Do not change any number in `shared/threshold_vectors.json` or `thresholds.default.json`** to make a test pass. Tests encode clinical intent; fix the code.
- **No invented data**: no made-up drug names, strengths, interactions, brand/Arabic names, URLs, API endpoints, library functions, or version numbers. Drug/interaction data must carry a `source` + `retrieved_on`.
- **No secrets in git.** No tokens, phone numbers, patient names, photos, or real readings in code, tests, fixtures or logs.
- **No PHI in push notifications** (no values, no drug names). See `notifier.py`.
- **No paid services, paid APIs, credit-card-gated free tiers, or app-store accounts.** (ADR-001)
- **No new dependency** without an ADR entry (name, license, why, alternative). Prefer stdlib / vanilla JS. Licenses must be OSI-approved open source.
- **No `innerHTML`/`eval`/dynamic `Function`** in the web app. Use `textContent`.
- **No network calls** from the web app except to the configured backend URL. No analytics, no CDNs, no external fonts.
- No force-push, no history rewrite on `main`, no disabling tests/CI, no `--no-verify`.

## 3. Mandatory behaviours
- **Server never trusts client severity**; it recomputes from `shared/thresholds.default.json`.
- **Patient-added medications are always `PENDING_CAREGIVER_REVIEW`** (server-enforced).
- **A dose slot may be resolved once** (unique index + `guard.js`). Never overwrite a resolved slot.
- **Implausible readings are rejected, not logged** (physiological bounds in thresholds file). OCR/voice values require human confirmation (HITL).
- **Offline-first**: every user action works with no network and is queued in the outbox; sync is idempotent by `event_id`.
- **All user-facing text is `ar-EG`**, RTL, in `i18n.js`. Min touch target 64dp, min body font 20px.
- Timezone is `Africa/Cairo` via IANA tz database (never hard-code `+02:00`; Egypt uses DST).

## 4. Work protocol (every task)
1. Restate the task and cite the ROADMAP item + acceptance criteria. If none exists, add one to ROADMAP first.
2. List files you will touch. Keep the diff small (one roadmap item per PR/commit).
3. Write/extend tests **first** for any logic. Clinical logic must be covered by vectors in `shared/`.
4. Run: `cd backend && python -m pytest -q` and `cd web && npm test`. **Do not claim "done"/"works" unless you ran them and they passed.** Say explicitly what you could not run (e.g. Docker, real iPhone).
5. Update docs (`SRAD.md` / `DECISIONS.md` / `ROADMAP.md`) in the same commit if behaviour or scope changed.
6. Final report format: `Changed:` files · `Verified:` commands + results · `Not verified:` · `Open questions:`.

## 5. Platform truths (do not contradict without a cited source added to DECISIONS.md)
- iPhone support = **installed PWA** (Safari → Share → Add to Home Screen). No native iOS build (needs paid Apple account or 7-day re-signing).
- A PWA **cannot guarantee exact local alarms** while closed. Reminders must be **server-sent push** plus an always-visible due list; the **server** detects missed doses.
- iOS cannot bypass Silent/Focus for PWA/ntfy pushes (Critical Alerts need an Apple entitlement). Do not promise otherwise in UI or docs.
- Web Push on iOS works only for a PWA installed to the Home Screen (iOS 16.4+) and is user-permission gated.

## 6. UI work
Read `docs/DESIGN.md` first. The vendored skill in `.claude/skills/mobile-app-ui-design/` may be used for *principles only*; its React/Tailwind/CDN/store-publishing advice is **overridden** by this file and DESIGN.md. Colour changes must keep every pair ≥ 7:1 (tests enforce it).

## 7. Code style
Python 3.12, type hints, stdlib-first, `pytest`. JS: ES modules, no build step, no framework, `node --test`. Small pure functions for anything clinical. No clever abstractions.
