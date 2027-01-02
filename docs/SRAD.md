# Software Requirements & Architecture Document (SRAD) — v3.0

**Project:** CareBridge Mom (`رعاية ماما`) · **Locale:** Egyptian Arabic (`ar-EG`), RTL · **License:** MIT
**Supersedes:** v2.2 (archived at `docs/archive/SRAD_v2.2_original.md`). Where v3 and v2.2 differ, v3 wins; the delta is in §2.
Binding companions: `AGENTS.md`, `docs/SAFETY.md`, `docs/DECISIONS.md`.

## 1. Purpose
An offline-first, elderly-friendly medication and vital-sign companion for one patient (mother) and one caregiver (son/daughter), covering a multi-drug regimen (hypertension, diabetes, LVH, anti-inflammatories), OTC vitamins, an **Omron M2 Basic (HEM-7120-E)** BP monitor and a **3G GLM-74** glucometer.
**Hard constraints:** 100 % free and open source; no app-store publishing; used over home Wi-Fi; must work on **iPhone and Samsung/Android**; AI-agent-proof (strict rules in `AGENTS.md`).

### Personas
- **Mother (Patient mode):** ≤ 5 big actions, Egyptian Arabic, high contrast, 64 dp targets, 20 px+ text.
- **Caregiver:** approves OTC additions, edits schedules, receives alerts, reviews trends.

## 2. What changed from v2.2 (and why)
| # | v2.2 | v3 | Reason |
|---|---|---|---|
| 1 | USB-sideloaded Android APKs | **Installable PWA** (iPhone + Android) hosted on GitHub Pages | Free iOS support is impossible natively (ADR-002) |
| 2 | On-device exact alarms, boot receivers, ADB provisioning | Server-side scheduler + Web Push + visible due list; server detects MISSED | PWAs cannot guarantee background alarms |
| 3 | Samsung `IMPORTANCE_HIGH` DND-bypass channel | ntfy app at urgent priority + documented Samsung settings | Not available to web apps |
| 4 | PostgreSQL option, device/user tables | SQLite only, 2 bearer tokens | One household; less to break |
| 5 | LLM/VLM/voice core of the product | **Optional Phase 3**, fenced, eval-gated | Unproven on Egyptian dialect/handwriting; safety (ADR-006) |
| 6 | Thresholds hard-coded in prose | Single JSON + golden vectors shared by Python and JS | Prevent drift and hallucinated edits |
| 7 | Push payload not specified | No PHI in pushes; generic Arabic text | Privacy |
| 8 | OCR "much better than Tesseract" | Marked hypothesis; must pass own eval (P3-0) | Unverified claim |
| 9 | Interaction check via OpenFDA/RxNorm/web search | Curated, pharmacist-reviewed rules table only | US datasets ≠ Egyptian market; web results unsafe for clinical decisions |

## 3. Functional requirements and status
| ID | Requirement | Status |
|---|---|---|
| F1 | Home with max 5 actions (due meds, add med, log reading, the call, SOS) | ✅ (the voice placeholder is removed: ADR-012) |
| F2 | Due list with big Taken/Skip, per-slot double-dose guard, "taken today?" answer from logs | ✅ |
| F3 | BP/glucose manual entry, instant offline severity feedback, implausible values rejected | ✅ |
| F4 | Server recomputes severity; CRITICAL/WARNING → caregiver push + stored alert | ✅ |
| F5 | Missed-dose detection after grace period, no back-fill, idempotent | ✅ |
| F6 | Patient-added meds forced to `PENDING_CAREGIVER_REVIEW`; caregiver approve/reject | ✅ |
| F7 | SOS: one-tap alert (CRITICAL) **and** a separate one-tap `tel:` call to the caregiver, the number typed once in Settings on her phone, or written in at deploy time from an optional secret | ✅ code · ⬜ dialer on her iPhone unverified (ADR-010) |
| F8 | Offline-first outbox, idempotent sync, rejected-event store | ✅ |
| F9 | Reminders to mom (Web Push T+0, T+15) | ✅ implemented · ⬜ real-device verification |
| F10 | Caregiver UI (approvals, schedules, alerts, doctor summary) | ✅ (schedule edit/delete ⬜) |
| F11 | Refill countdown, low-stock alerts | ✅ |
| F12 | Drug catalog + autocomplete + interaction warnings | ✅ engines · ⬜ real data (ships empty by design) |
| F13 | Doctor-visit summary (printable) + trajectory | ✅ basic · ⬜ charts/heatmap |
| F16 | Stale-phone (dead-man's switch) alert; read-aloud; tap chime; backups | ✅ |
| F14 | A photo attached to a reading or a medication, kept on the phone, with retake/remove | ✅ no extraction (ADR-011) · ⬜ camera on her iPhone unverified |
| F14b | Photo → value (OCR/VLM) with HITL | ⬜ P3 (P3-0 eval set still empty) |
| F15 | Egyptian-Arabic voice Q&A, template answers | ⬜ P3 — the device-side tile was removed (ADR-012); self-hosted STT is the only compliant path |

## 4. Architecture
```
 Mom's phone (PWA)                         Home PC (Docker, free)                Caregiver
 ┌──────────────────────┐   HTTPS (free     ┌────────────────────────────┐   ntfy push   ┌───────────────┐
 │ ar-EG RTL UI         │   tunnel, ADR-5)  │ FastAPI  /v1/*             │──────────────▶│ ntfy app +    │
 │ IndexedDB + outbox   │◀─────────────────▶│  • auth (2 bearer tokens)  │  (generic     │ PWA (caregiver│
 │ guard.js, thresholds │  idempotent sync  │  • recompute severity      │   text only)  │  token)       │
 │ service worker shell │                   │  • missed-dose scheduler   │               └───────────────┘
 └──────────────────────┘                   │ SQLite (WAL)  ntfy server  │
                                            └────────────────────────────┘
 Static code: GitHub Pages (no data)         Phase 3 (optional): Ollama/Whisper/Piper on same PC
```

### Key flows
**Critical reading:** phone classifies offline → shows warning → outbox → `POST /v1/sync/events` → server re-classifies (ignores client severity) → alert row → ntfy push → caregiver opens app → `GET /v1/alerts/unacknowledged` → `POST /v1/alerts/{id}/ack`. If push fails, polling still finds it.
**Dose:** slot = (schedule_id, scheduled UTC instant). First resolution wins (`ux_dose_slot`). Server scheduler inserts `MISSED/AUTO_TIMEOUT` after `scheduled + grace`.
**OTC add:** patient event → server forces `PENDING_CAREGIVER_REVIEW` + `OTC_SELF_ADDED` → `OTC_MED_ADDED` INFO alert → caregiver approves.

## 5. API (v1) — implemented
All routes except `/healthz` need `Authorization: Bearer <token>`. Roles: PATIENT, CAREGIVER.
| Method & path | Role | Purpose |
|---|---|---|
| `GET /healthz` | none | liveness |
| `GET /v1/me` | any | role + push/sign-off status (also patient heartbeat) |
| `GET /v1/push/public-key`, `POST /v1/push/subscribe` | any / patient | Web Push setup |
| `GET /v1/summary?days=` | caregiver | adherence, BP/glucose stats, trajectory, med lists |
| `GET /v1/thresholds` | any | active thresholds |
| `POST /v1/sync/events` | any | batch ≤ 200 events `{event_id, entity, payload}`; entities: `health_measurement`, `dose_log`, `medication`, `schedule` (caregiver only), `sos`. Returns per-event `applied` / `duplicate` / `rejected:<reason>` |
| `GET /v1/medications`, `GET /v1/schedules`, `GET /v1/dose-logs?since_utc=` | any | pull-down |
| `POST /v1/medications/{id}/review?decision=APPROVED\|REJECTED` | caregiver | approve/reject |
| `GET /v1/alerts/unacknowledged`, `POST /v1/alerts/{id}/ack` | caregiver | alert inbox |

## 6. Data model
Implemented subset in `backend/app/db.py` (SQLite): `processed_events`, `medications`, `medication_schedules`, `dose_logs`, `health_measurements`, `caregiver_alerts`, `audit_logs`. Column names follow v2.2 §5. **Deferred tables** (`drug_catalog`, `drug_catalog_fts`, `prescriptions`, `device_profiles`, `alert_thresholds`, `ai_interaction_logs`) keep the v2.2 definitions until their roadmap phase; adapt FTS5 usage to the chosen client-side index.

## 7. Non-functional requirements
- **Accessibility:** touch ≥ 64 px, body ≥ 20 px, RTL, visible focus, tap chime + vibration. **WCAG AAA (≥ 7:1) contrast is enforced by `web/tests/theme.test.js` for every theme × accent pair** (an earlier version claimed AAA but the green was only 6.3:1; fixed 2026-12-30). Customisable theme / accent / text size / name per device (`docs/DESIGN.md`).
- **Reliability:** idempotent events, atomic local write + outbox, push best-effort + polling, no silent data loss (rejections stored).
- **Security:** constant-time token compare, CORS allow-list, no secrets in git, no PHI in pushes, `textContent`-only DOM, audit log of accepted events. Tokens live in `localStorage` of the family phones (acceptable for threat model: private household; rotate by editing `.env`).
- **Performance:** UI shell cached by service worker; no framework; sub-second local interactions.
- **Privacy:** data only on the family phones and the owner's server.
- **Cost:** 0 (ADR-001).

## 8. Testing & verification
`cd backend && python -m pytest -q` (48) · `cd web && npm test` (36) · CI on every push · `tools/e2e_smoke.py` (real Chrome, manual). Golden vectors in `shared/` are the clinical contract. **Not yet verified:** Docker build, real iPhone/Samsung install, Web Push delivery, ntfy delivery.

## 9. Recommendations added in v3 (beyond the brief)
1. **Alert-fatigue controls**: per-patient thresholds, WARNING-level daily digest, "re-measure in 5 min" flow.
2. **Escalation to a second caregiver** if the first doesn't acknowledge a CRITICAL alert within N minutes (needs a second ntfy topic).
3. **Dead-man's switch**: server alerts caregiver if mom's phone hasn't synced for X hours (catches dead battery / lost Wi-Fi, which a PWA can't signal).
4. **Backups** (nightly SQLite `.backup` + restore drill).
5. **Pill-box photo verification** step in HITL when caregiver adds a prescription.
6. **Symptom check-in** after critical readings using fixed tap choices (no free-text AI).
7. **Printable doctor summary** first as a print stylesheet (zero deps) before any PDF library.
8. **Read-aloud via device TTS** (`speechSynthesis`, free, offline on most phones) as a Phase 1 stand-in for Piper — verify Arabic voice availability on mom's phone first.
9. **Threshold changes audit** and `clinician_signoff` flag surfaced in the caregiver UI.
10. **Consider a simple large-print paper fallback** (weekly schedule PDF) for outages.
