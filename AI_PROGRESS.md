# AI_PROGRESS.md — handoff log for the next AI / developer

Read `AGENTS.md` first (binding rules). This file is the narrative: what was built, why, what was *actually verified*, what is still unproven, and exactly what to do next. Update it at the end of every work session (append a dated entry at the bottom; keep sections 1–5 current).

_Last updated: 2026-12-30 by Claude Sonnet 5.5 (session 01YBkPqUM7DbGJsAFbreZxVn)._

---

## 1. Where the project stands (one paragraph)
A working, tested baseline of a free, open-source, offline-first Egyptian-Arabic medication/vitals companion exists: a vanilla-JS **PWA** (patient + caregiver modes), a **FastAPI + SQLite** backend, shared clinical thresholds with golden test vectors, server-side missed-dose detection, ntfy caregiver push, Web Push reminders for the patient, refill and stale-phone alerts, a printable doctor summary, backups, CI and a GitHub Pages deploy. **Tests: 48 backend + 66 web, all passing. A real-Chrome end-to-end smoke (`tools/e2e_smoke.py`) passes.** What has *never* been run: Docker, anything on a real iPhone/Samsung, real Web Push delivery, real ntfy delivery, the Pages workflow. Do not assume those work.

## 2. Key decisions and the reasoning behind them
1. **PWA, not native APK/IPA (ADR-002).** The owner needs iPhone + Samsung compatibility at zero cost. Free iOS sideloading expires every 7 days; Android-only APKs leave iPhone out. A PWA is the only option that is free, cross-platform and needs no app store. *Cost accepted:* no exact local alarms, no Do-Not-Disturb bypass. *Mitigation:* the **server** owns the clock (missed-dose detection, reminders), the patient app shows a due list, and the caregiver gets ntfy pushes.
2. **The server never trusts the client's severity.** Phone classifies offline for instant feedback; server recomputes from the same JSON and ignores what the client claimed (tested with a "lying client").
3. **One clinical source of truth:** `shared/thresholds.default.json` + `shared/threshold_vectors.json`, consumed by Python and JS and tested in both. An AI "fixing" a test by editing a vector is explicitly forbidden in `AGENTS.md`.
4. **No AI in the safety path.** Alert text is hard-coded Arabic (`services.py::ALERT_TEXT`, `i18n.js`). Phase 3 AI is optional, fenced, and eval-gated. The original SRAD's claims about Qwen2.5-VL/Whisper quality on Egyptian Arabic were **unverified**, so they are treated as hypotheses.
5. **No invented medical data.** The drug catalog (`shared/drug_catalog.seed.json`) and interaction rules (`shared/interaction_rules.json`) ship **empty on purpose**, with tests asserting that. The engines exist and are tested with synthetic fixtures; real data must come from the patient's actual boxes or a licence-verified dataset, with `source`/`reviewed_by`. Only *reviewed* rules ever fire. A duplicate-active-ingredient check works without any rules.
6. **Privacy:** push payloads (ntfy and Web Push) contain no readings and no drug names. Data lives on the family phones + owner's server; GitHub Pages hosts code only.
7. **Vanilla JS, no build, minimal deps** — fewer places for an AI to hallucinate APIs, nothing to break, trivial to host.
8. **No back-fill rule in the scheduler:** a schedule created/edited after its slot never produces a phantom MISSED or a late reminder (tested).
9. **SQLite single-household** instead of PostgreSQL; two bearer tokens (constant-time compare). Adequate for the threat model (private family), not for multi-tenant use.

## 3. Things I found wrong or risky in the original SRAD (v2.2)
- Android-only/ADB plan contradicted the "iPhone compatible" requirement.
- On-device exact alarms / DND-bypass are impossible in a PWA (documented trade-off).
- Thresholds are clinical defaults with **no physician sign-off** (`clinician_signoff: false`). Concerns logged in `docs/SAFETY.md` §2: unknown-context glucose rule, DIA < 60 alone as CRITICAL (alert-fatigue / false alarms in the elderly), single-reading escalation, daily WARNING_HIGH noise.
- "Hypoglycemia sugar-intake prompt" is clinical advice → not implemented until a doctor approves the exact Arabic text.
- OpenFDA/RxNorm/web search are not trustworthy sources for Egyptian-market interactions → replaced by curated, reviewed rules.
- Piper/Whisper/Qwen quality claims, "WCAG AAA compliant" and "sub-50 ms FTS5" were asserted, not measured. (AAA was then measured on 2026-12-30: our own green failed at 6.3:1 and was darkened; now test-enforced.)

## 4. Bugs caught during the build (so you don't reintroduce them)
- Pydantic model declared *inside* `create_app` with `from __future__ import annotations` made FastAPI treat the body as a query param (422). Keep request models at module level.
- A schedule referencing an unknown medication raised an FK error (500). It must return `rejected:unknown_medication`.
- `node --test tests/` (directory form) fails on Node 22; use `node --test tests/*.test.js`.
- ntfy `Title` header with Arabic must be RFC-2047 encoded (HTTP headers are latin-1). **Still unverified on real phones.**
- Backup filenames collided within one second → add microseconds.
- **One shared SQLite connection used from FastAPI's thread pool + scheduler thread raised `InterfaceError` → HTTP 500** (surfaced in the browser as a misleading CORS error). Found by the e2e run. Fixed with `LockedConn` in `db.py` (serialised, eager results) and a concurrency regression test that fails without it. Keep every DB access going through `connect()`.
- A syntax slip in a DOM-only module is invisible to unit tests: `web/tests/shell.test.js` now parses every `src/*.js` and checks the service-worker shell lists every module (a missing file would break offline).
- `docker build` context must be the repo root so `shared/` is copied (`CBM_SHARED_DIR`).

## 5. Verification status (be honest — update this table)
| Area | Status |
|---|---|
| Threshold classification, both languages, 29 golden vectors | ✅ automated |
| Sync idempotency, auth/roles, forced PENDING for patient meds, double-dose slot lock | ✅ automated |
| Missed-dose, reminders (T+0/T+15, no stale, no back-fill), stale-phone, refill alert, summary/trajectory, backup, interaction advisory | ✅ automated |
| Patient + caregiver UI flows in desktop Chrome against the real server (incl. toast, critical confirm, rejected list, schedule edit, charts, no overflow at 3 text sizes) | ✅ manual smoke (`tools/e2e_prepare.sh` then `tools/e2e_smoke.py`) |
| Threshold override validation, WARNING digest, escalation, rate limit, encrypted backup, day-part summary, thread-safe DB | ✅ automated (backend 60 tests) |
| Eval scoring harness (`tools/eval_ocr.py`) | ✅ automated; ❌ no real photos/labels yet |
| Dockerfile / docker-compose | ❌ never built |
| GitHub Pages workflow | ❌ never run |
| App icons | ✅ committed PNGs, reviewed visually at 512 px; ❌ not seen on a real home screen |
| PWA install + offline on real iPhone (≥16.4) and Android/Samsung | ❌ not tested |
| Web Push delivery to an installed PWA (needs `tools/gen_vapid.py` keys, HTTPS) | ❌ not tested |
| ntfy delivery + Arabic title + Samsung battery/DND behaviour | ❌ not tested |
| Free HTTPS tunnel from phones to home server | ❌ not chosen/tested |
| Physician review of thresholds and Arabic wording | ❌ not done |
| Colour contrast (all theme × accent pairs ≥ 7:1) | ✅ automated (`theme.test.js`) |
| Emergency tile is a real `tel:` link with a dialable number; no number → Settings, never a dead link (ADR-010) | ✅ automated (`phone.test.js`) + desktop-Chrome check of the rendered anchor |
| The `tel:` dialer on a real iPhone, Safari and installed | ❌ not tested (device) |
| Voice: intent routing, no-advice invariant, confidence gates, context read from the log, clip deleted, nothing written, 503/422 paths | ✅ automated (`tests/test_voice.py`, 52 tests) |
| Voice: phone side — container choice, consent, the four unavailable states, posting the clip, typed fallback, recorder releases the mic | ✅ automated (`web/tests/voice.test.js`, 14 tests) |
| Voice: transcription quality on her voice, and speed/RAM on the real host | ❌ not measured — no eval set, no host access |
| Voice: the record button and the microphone prompt in the **installed** iOS app | ❌ not tested (device) |
| Camera opens directly and the photo is stored with the record, offline, and never enters the outbox (ADR-011) | ✅ desktop Chrome (set_input_files → shrink → IndexedDB → thumbnail → viewer → retake/remove); ⬜ real iPhone camera |
| Photos survive storage pressure / a reinstall | ❌ not tested |
| 64 px targets, screen reader, real-device text-size check | ❌ not measured (CSS sets 64 px minimums; verify on phones) |

## 6. Next steps, in priority order
**A. Make it safe to use (blockers before real use)**
1. Owner chooses the free HTTPS route (Tailscale Funnel/Serve vs Cloudflare Quick/Named tunnel — verify current free terms), brings up Docker (or plain uvicorn), runs the first-run checklist in `docs/DEPLOY_FREE.md`. Fix whatever breaks and record it in `OPEN_QUESTIONS.md`.
2. Enable GitHub Pages (Settings → Pages → GitHub Actions); confirm the workflow passes and the site loads.
3. Install the PWA on a real iPhone and a Samsung; verify offline logging + sync; verify Web Push (`gen_vapid.py` → `.env` → "تفعيل تذكيرات الدوا").
4. Set up ntfy (self-hosted) on the caregiver phone; verify the Arabic title and urgent priority; apply Samsung battery settings.
5. **Take `docs/SAFETY.md` to the physician**; resolve the §2 questions; then update `thresholds.default.json` + vectors together (same commit, with the doctor's name/date in the commit message) and set `clinician_signoff: true`.
6. Seed the real medication list **manually as caregiver** from the actual boxes (don't wait for the catalog).

**B. Finish Phase 1/2 gaps (small, well-scoped, testable)**
7. ~~Schedule edit, rejected list, re-measure confirm, thresholds override, WARNING digest, escalation, charts, icons~~ — all DONE (see session log 2026-12-30). Remaining polish: print layout with real data; audit-log viewer; legibility of chart text on the real phone.
13. Arabizi / phonetic search for the catalog (deliberately *not* guessed yet); fill `drug_catalog.seed.json` from verified sources (`source`+`retrieved_on`) and have a pharmacist fill `interaction_rules.json` (then update the "ships empty" tests in the same reviewed commit).
14. ~~Encrypted backups, rate limiting~~ done. Still open: token rotation procedure; whole-disk encryption on the home server (owner's OS).

**C. Optional AI (Phase 3) — only after an eval set exists (ROADMAP P3-0)**
15. The scoring harness exists (`tools/eval_ocr.py`). Collect ≥30 real photos (prescriptions, Omron M2 LCD, GLM-74 LCD) + ≥30 Egyptian-Arabic voice clips with ground truth; set pass bars *first*.
16. Vision → HITL confirm screen (compare Qwen2.5-VL via Ollama vs PaddleOCR). Voice → faster-whisper → regex/closed-set intent router → **template** replies from DB → Piper/device TTS. LLM only classifies intent into a closed tool set; it never writes clinical text.

**D. Only if PWA limits hurt:** Capacitor Android wrapper (USB APK, exact alarms) for mom's phone if she uses Android.

## 6b. UI redesign notes (2026-12-30)
- Design skill `ceorkm/mobile-app-ui-design` (MIT, plain markdown, reviewed) is vendored in `.claude/skills/`; its React/Tailwind/CDN/glassmorphism/44 pt/ASO advice is **overridden** by AGENTS.md + `docs/DESIGN.md`.
- New: `theme.js` (themes/accents/sizes, WCAG maths), `ui-logic.js` (greeting, today's slots, progress, next dose — pure, tested), `icons.js` (own SVGs), `dom.js`, `appearance.js`.
- Fixed while redesigning: home drew before first sync finished (now re-renders after sync); 60 s refresh could pull the caregiver out of the screen they were on (`screen` is now tracked by `show`).
- Follow-ups: verify on real phones at normal/large/xlarge; real app icons; caregiver screens still use the older card layout (themed, but not redesigned); toast confirmations and the caregiver tile redesign were added afterwards (see session log).

## 7. How to work on this repo (for the next AI)
1. Read `AGENTS.md`, then `docs/DECISIONS.md`, `docs/SAFETY.md`, `docs/ROADMAP.md`, `docs/OPEN_QUESTIONS.md`.
2. Pick **one** roadmap item; write tests first; keep the diff small.
3. Run `cd backend && pip install -r requirements-dev.txt && python -m pytest -q` and `cd web && npm test`. For UI changes also run `tools/e2e_smoke.py` (see its docstring for setup).
4. Update the verification table in §5 and append to §8 below. Never write "works" for something you didn't run.
5. Unsure about a drug, dose, API or limit? Write `TODO(verify)` + an entry in `OPEN_QUESTIONS.md`. Do not guess.

### Handy copy-paste prompt for another AI
> You are working in the `carebridge-mom` repo. Read `AGENTS.md` and `AI_PROGRESS.md` completely before doing anything. Implement ONLY roadmap item `<ID>` from `docs/ROADMAP.md`. Follow the work protocol in AGENTS.md §4: tests first, run both test suites, update docs, and finish with `Changed / Verified / Not verified / Open questions`. Do not invent medical data, thresholds, APIs or version numbers; if unsure, add `TODO(verify)` and stop that sub-task.

## 8. Session log
- **2026-12-19** — Repo created by owner; baseline scaffold: shared thresholds + vectors, FastAPI backend (sync, alerts, scheduler, ntfy), PWA, docs, CI/Pages, Docker (unbuilt). Added Phase 1: Web Push reminders, caregiver UI, refill/stale alerts, summary API, backup tool, glucose-context requirement, read-aloud, printable doctor summary, e2e smoke.
- **2026-12-20** — Added reviewed-only interaction advisory + duplicate-ingredient check (empty rules file), catalog search engine (empty seed, synthetic test fixtures), caregiver schedule enable/disable, this file. Note: the GitHub integration in the first session could not create repos (403), so the owner created `BasantAwad/carebridge-mom` and it was attached; pushes work.
- **2026-12-30** — Vendored design skill; `docs/DESIGN.md`; themed/customisable/friendly UI redesign with AAA-tested colours; screenshots; fixed stale first paint and screen-tracking bug.
- **2027-01-02 (late)** — Build stamp and self-update (ADR-013), after a phone showed a tile two deploys out of date. `web/src/build-info.js` (committed `dev`; the Pages workflow overwrites it from `GITHUB_SHA` + UTC time) and `web/src/build.js` (commit/date, one console line on start); two rows at the top of حالة التطبيق and «تحديث التطبيق» (unregister the worker, delete every cache except `cbm-prefs`, reload; refuses offline). The workflow also appends `// build <sha>` to `web/sw.js`, because a byte-identical worker is never reinstalled — which is why the deploy was not landing. Shell cache v13, `build.js`/`build-info.js` precached. Tests: 125 web, 97 backend. **Not verified:** pressing the button on her iPhone, and that a build older than the button can be recovered without a manual clear.
- **2027-01-02 (night 2)** — Two things from her reading screen. (1) **The bug:** «القراءة دي مش منطقية» on a good 107/79. Reproduced: her numbers save fine as ASCII, an empty box was `Number('') = 0` and therefore impossible, and an Arabic keypad's ٠-٩ are silently dropped by `<input type="number">` — the form looked filled and the app saw nothing. New `web/src/reading-input.js` (Arabic-Indic + Persian digits, separators, `parseField` never returns 0 for an empty box, `missingFields`), boxes are `type="text" inputmode="numeric"`, the message names the empty box, and the implausible message is kept for genuinely impossible numbers. Tests: 6 new. (2) **The camera tile:** «صوّر القياس» beside «تسجيل قياس», opening the camera from the tap itself (`photoField.open()`, called synchronously inside the tap), the shot attached to the form, no OCR; «إضافة فيتامين أو دوا» full width so the two reading tiles share a row and the grid keeps no gap. ADR-015, ROADMAP P1-16/P1-17, README, OPEN_QUESTIONS. Tests: 131 web, 97 backend. **Not verified:** the camera and the Arabic keypad on her iPhone (desktop Chrome only, with a stubbed file input).
- **2026-12-30 (later)** — "Apply all missing": backend (threshold override + validation, WARNING digest, CRITICAL escalation topic, rate limiting, day-part adherence, encrypted backups; commit d867ac1). UI: toast confirmations, neutral critical-reading confirm, server thresholds cached with bundled fallback, caregiver tile redesign, schedule edit (time/grace/days), shared rejected-events screen with Arabic reasons, doctor-summary line charts + day-part bars, real icons (Pages no longer generates them), e2e extended (3 text sizes). Found and fixed a real concurrency bug (SQLite connection shared across threads). Added the P3-0 scoring harness. Later the same day: Arabic doctor-summary note, 7/14/30-day chart switch, 13 px chart text, diagnostics screen, token-rotation steps in `DEPLOY_FREE.md`. Bug caught by e2e: passing a click handler a default parameter (`summary(days=30)`) receives the click Event, so menu handlers must wrap calls. **Not possible from here:** real phones, physician sign-off, real drug/interaction data, Docker daemon, Phase 3 data collection.
- **2027-01-01** — Online medicine lookup (`drugsearch.py`, `/v1/drugs/search`, `/v1/drugs/alternatives`, `web/src/drugs.js`): server-side cache of the CC0 dataset (checked 2026-12/2027-01: 25,070 rows, columns commercial_name_en/ar, scientific_name, manufacturer, drug_class, route, price_egp). Found while testing on real data: ingredient-only alternatives mixed strengths (Amaryl 1/2/4 mg next to 3 mg) -> now strength-matched when parseable. Added `tools/seed_medications.py` + git-ignored `data/mom_meds.local.json` (9 items read from the family's photos; handwriting notes kept only as `_read_from_photo` hints, never as instructions; one unreadable box omitted; no schedules, times to be set in the app). Arabic ingredient search (e.g. كولشيسين) finds nothing because the dataset's Arabic is a transliteration of the *brand*; search by English ingredient or brand.
- **2027-01-02 (night)** — The emergency number moved out of the repo (owner's answer: "deploy secret"). Committed `web/config.json` now ships `caregiver_phone: ""`; `.github/workflows/pages.yml` writes the file at deploy time from the `CAREGIVER_PHONE` repository secret when it is set; with no secret the deploy still succeeds, empty, with a `::warning::`, and the number is typed once in الإعدادات on her phone. Runtime fallback is loud, not silent: with no number the home screen shows a red warning card above everything else (`phoneWarning`), the red tile becomes a button that opens Settings instead of a `tel:` link, the Settings reset chip only appears when a deploy default exists, and the SOS failure message no longer tells her to call a number the app does not have (`sosFailedNoNumber`). `sw.js` serves `config.json` network-first (cached only offline) so a shell-cached number cannot outlive a redeploy; shell cache v12. New guard test scans `web/` and `shared/` for an Egyptian mobile number and fails if one is committed (tests keep obviously fake `01000000001`-style numbers and are excluded), plus tests that the workflow uses the secret when set and does not fail without it. Docs: README, ADR-010 rewritten, DEPLOY_FREE step 2, ROADMAP P1-12, OPEN_QUESTIONS. Tests: 120 web, 97 backend. **Note:** the number committed earlier is still in the git history; removing it from history needs a rewrite, which is the owner's call. Not verified on a device: unchanged (the dialer test in OPEN_QUESTIONS).
- **2027-01-02 (later)** — Owner's three changes: **the call**, **the camera**, **the voice tile**. (1) The emergency tile is now `<a href="tel:">` (`web/src/caregiver-phone.js`): E.164 normalisation (an Egyptian `01…` becomes `+20…`), a grouped LTR display form, `pointer-events:none` on the icon and label (the classic reason a `tel:` link is dead on iOS), the number as `caregiver_phone` in `web/config.json` (data, not code) with a Settings field and a reset, and SOS split into its own tile. `emergencyScreen` is gone. (2) `web/src/photo.js` + a `photos` store (IndexedDB v2, guarded upgrade): `capture="environment"` opens the camera directly, canvas re-encode to 1280 px JPEG, stored under `measurement:<id>` / `medication:<id>`, thumbnail → viewer → retake/remove, shown in the reading history (the backend now returns `measurement_id`) and on the due card. Nothing enters the outbox; no OCR. (3) The voice tile is removed: Web Speech is still unavailable in iOS Home Screen web apps (WebKit 225298 LATER; caniuse note; Siri/Dictation must be on; a mic prompt on every cold launch; silent hangs per bug 321436), and the recogniser is the system's, which the privacy model does not allow. Tests: 118 web (was 108), 97 backend. Docs: ADR-010/011/012, README, ROADMAP P1-12..14, SRAD F1/F7/F14/F15, SAFETY §4/§5, OPEN_QUESTIONS. **Not verified:** the dialer, the camera and photo persistence on her iPhone 11 (iOS 27.3.1) — device tests listed in OPEN_QUESTIONS.
- **2027-01-02** — Morning line (ROADMAP P1-11, ADR-009), owner's request: «صباح الفل يا ست الكل», «وحشاني». Added `shared/greetings.json` (12-line ar-EG bank + morning window + in-app window) and `shared/greeting_vectors.json` (pins the rotation across languages); `backend/app/greetings.py` (validation, LCG bag shuffle, morning minute, the on/off switch), `scheduler.send_greeting` (once a day at 12:00 local as the owner chose, stepped clear of dose reminders, skipped after a morning heartbeat, marked before sending), `push.send_greeting` + `reminder_payload(kind=)`, `greeting_pref` sync entity -> `kv('greeting')`; web `greeting-logic.js` (same rotation), `greeting.js` (bank fetch, `cbm-prefs` mirror, `greeting_pref` enqueue), home card, المظهر toggle, `sw.js` greeting branch (no tag/renotify/requireInteraction/vibrate, cache-mirrored off switch), `greetings.json` in the shell + Pages copy step. Tests: 15 backend + 8 web, all suites green (97 backend / 108 web). **Not verified:** anything on her iPhone 11 (iOS 27.3.1) — push arrival, silent switch, grouping; and whether 12:00 suits her mother's day. The hour started at 09:00 and moved to 12:00 the same day on the owner's word («Morning text Is 12 pm»); the in-app window widened to 05:00–14:00 so the line is on screen when the push lands. e2e smoke not run in this session (no browser in the sandbox); the new card is plain `textContent` and adds no interaction, and the appearance screen only gained a chip pair.
