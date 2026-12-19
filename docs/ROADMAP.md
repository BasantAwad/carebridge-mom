# Roadmap (one item = one small commit; follow AGENTS.md §4)

Status legend: ✅ done in scaffold · ⬜ todo

## Phase 0 — Baseline (this scaffold)
- ✅ Shared thresholds + golden vectors, Python + JS classifiers (69 tests)
- ✅ FastAPI: auth (2 roles), idempotent sync, server-side severity, alerts, ack, SOS, medication review, schedules
- ✅ Missed-dose scheduler (no back-fill) + ntfy notifier (generic payloads)
- ✅ PWA: ar-EG RTL home (5 actions), due list with double-dose guard, BP/glucose entry, add-med (pending review), emergency, setup
- ✅ Outbox sync, service worker shell cache, CI, Pages workflow
- ⬜ Docker build + PWA on real devices **not yet verified**

## Phase 1 — Make it usable daily (MUST precede real use)
- ⬜ **P1-1 Web Push reminders to mom** (VAPID, `pywebpush`; subscribe in PWA; server sends at T+0 and T+15). *Accept:* test pushes arrive on an installed iPhone PWA and Android Chrome PWA; subscription stored server-side; no PHI in payload. `TODO(verify)` library API from its docs.
- ⬜ **P1-2 Caregiver screen** (same PWA, role detected from token): pending med approvals, schedule editor (add/edit time/grace), unacknowledged alerts list + ack, thresholds viewer. *Accept:* every `/v1` caregiver endpoint reachable from UI.
- ⬜ **P1-3 Glucose context required** (cannot save without choosing fasting/after-meal/other).
- ⬜ **P1-4 Pull dose logs + "did I take it?" voice-free card** across devices (`/v1/dose-logs` into IndexedDB).
- ⬜ **P1-5 Refill countdown** (decrement `current_stock` on TAKEN, alert < 5 days; add `LOW_STOCK` event path).
- ⬜ **P1-6 Rejected-events UI** (show `rejected` store items to user/caregiver).
- ⬜ **P1-7 Caregiver polling fallback** (visibility/online refresh of `/v1/alerts/unacknowledged`).
- ⬜ **P1-8 Backups**: nightly SQLite `.backup` script + restore doc.
- ⬜ **P1-9 Real icons & screenshots**.

## Phase 2 — Safety depth
- ⬜ Local drug catalog (IndexedDB/SQLite-WASM) with Arabic/English/Arabizi prefix search; data with `source`+`retrieved_on`+verified licence
- ⬜ Interaction rules table (pharmacist-reviewed) + `interaction_warning_ar`
- ⬜ Doctor Visit PDF (print-to-PDF CSS view first; no new deps)
- ⬜ Analytics: 7/14/30-day charts (inline SVG), adherence heatmap, 14-vs-14 trajectory
- ⬜ Per-patient thresholds + daily digest for WARNING level + re-measure confirmation (SAFETY §2)
- ⬜ Audit log viewer, diagnostics screen (outbox, last sync, push status)

## Phase 3 — Optional AI (only after P3-0 passes)
- ⬜ **P3-0 Eval set**: ≥ 30 real photos (prescriptions, Omron M2 LCD, GLM-74 LCD) + ≥ 30 Egyptian-Arabic voice clips with ground truth; define pass bars (e.g. LCD digits exact-match ≥ 95% after HITL) *before* choosing models.
- ⬜ Vision OCR → HITL confirm screen (Ollama + Qwen2.5-VL or PaddleOCR; compare)
- ⬜ Voice: faster-whisper STT → intent router (regex first) → **template** answers from DB; Piper TTS
- ⬜ LLM only for intent classification into a closed set of tools; response text from templates

## Phase 4 — Only if PWA limits hurt
- ⬜ Capacitor Android wrapper (APK sideload over USB, exact alarms) for mom's phone if she uses Android
- ⬜ Revisit iOS options only if a free path exists
