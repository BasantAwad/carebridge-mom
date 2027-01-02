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
- **Schedule.** Base 09:00 local (after breakfast, after the morning dose), 20-minute steps to 10:30, and a
  40-minute guard around every dose reminder (the dose time and each reminder offset). No room → no greeting that
  day. Marked sent *before* sending: one a day at most beats a retry, and a missed push still leaves the line on
  the home screen. Skipped when her phone already opened the app that morning.
- **Push shape.** `{title: line, body: "", url: "./", kind: "greeting"}`: no alarm flag, no `tag`, no `renotify`,
  no `requireInteraction`, no `vibrate`. iOS ignores most of those, silent mode wins over all of them, and a greeting
  must never look urgent.
- **Off.** Three layers, because "permanent" has to survive a dead connection, a stale server and a shell upgrade:
  the per-device setting (`cbm_ui.greet`), a `cbm-prefs` cache entry the service worker reads before showing a
  pushed line, and a queued `greeting_pref` event the server applies to `kv('greeting')`.
- **Cost.** No new dependency, no schema change: `kv`, the outbox, the sync event and the push path already exist.
