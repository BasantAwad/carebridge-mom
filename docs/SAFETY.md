# Clinical Safety Rules

> CareBridge Mom is a **family reminder and monitoring aid, not a medical device**. It never replaces the doctor's instructions. Every threshold below is a **default from SRAD v2.2 §3.5 and has NOT been signed off by a physician** (`clinician_signoff: false` in `shared/thresholds.default.json`). Before real use, the treating doctor must review this file and the thresholds, and the flag is flipped only after that.

## Online medicine lookup is a typing aid only
The lookup (`backend/app/drugsearch.py`) never feeds alerts, doses, schedules or interaction checks. Its dataset has no stated provenance (maintainer points users to the EDA for verification); Arabic names in it are machine transliterations; prices are dropped. "Same ingredient" results are filtered to the same strength when the name carries one, are labelled *not a prescribed substitute*, and are caregiver-only. Interaction rules and the catalog still ship empty.

## 1. Implemented thresholds (source: SRAD v2.2 §3.5)
| Metric | Rule | Severity |
|---|---|---|
| BP | SYS ≥ 180 or DIA ≥ 120 | CRITICAL_HIGH |
| BP | SYS < 90 or DIA < 60 | CRITICAL_LOW |
| BP | SYS ≥ 140 or DIA ≥ 90 | WARNING_HIGH |
| BP validity | SYS 40–300, DIA 20–200 | else INVALID (rejected, never logged) |
| Glucose | < 70 mg/dL | CRITICAL_LOW |
| Glucose | > 300 any time, or > 250 fasting | CRITICAL_HIGH |
| Glucose | > 140 fasting, or > 200 two hours after a meal | WARNING_HIGH |
| Glucose validity | 20–700 mg/dL | else INVALID |

Precedence: INVALID → CRITICAL_HIGH → CRITICAL_LOW → WARNING_HIGH → NORMAL.
Boundaries are pinned by `shared/threshold_vectors.json` (run by both backend and web tests).

## 2. Issues found in the SRAD that the doctor must decide (see OPEN_QUESTIONS.md)
1. **Glucose with unknown meal context** — SRAD does not say. Baseline: critical rules apply; warning at >200. This may miss a fasting 141–200. The UI should force a context choice (Phase 1).
2. **"Low BP" as CRITICAL** for DIA < 60 alone — common and often harmless in elderly people on antihypertensives; may cause alert fatigue or false alarms. Confirm.
3. **Alert fatigue**: a hypertensive patient may sit in "WARNING_HIGH" (≥140) daily. Consider per-patient personalised thresholds and a daily digest for WARNING level (Phase 2).
4. **Hypoglycemia on-screen prompt** (SRAD: "Sugar Intake Prompt") — wording/instruction is clinical advice. Not implemented. Needs doctor-approved text, hard-coded, never LLM-generated.
5. **Single reading vs trend**: one reading triggers critical alerts. Doctors usually re-measure after rest; consider a "re-measure in 5 min" confirmation flow (Phase 2).
6. **SKIPPED vs symptom**: SRAD logs symptoms (dizzy, nausea). Define which symptoms escalate.

## 3. Medication & interaction rules
- Interaction warnings come from a **curated, source-cited rules table reviewed by a pharmacist/doctor**, never from an LLM and never from web search results.
- Warnings use conservative wording: *"Ask the doctor or pharmacist before taking this"*. No "safe/unsafe" verdicts.
- Do not bundle drug data whose licence is unverified. `TODO(verify)`: licence of Egyptian Drug Authority price lists / any dataset before bundling. Until then, caregiver enters medications manually.
- Brand→generic mappings (e.g. Cosempril, Elacard, Nexiresura mentioned in the SRAD) must be verified against the actual prescription box/leaflet, not assumed.

## 4. Data & privacy
- No PHI in push payloads. No analytics. Health data stays on the family phones and the owner's server.
- Prescription/meter photos stay **on the phone** (`docs/DECISIONS.md` ADR-011): never in the sync outbox, never on the server, never in a push, never with a third party. The caregiver's printed summary therefore cannot show them; show the phone at the appointment.
- No OCR ships: nothing is read out of a photo, and the form says so. Any future extraction is bound by §5.
- Backups: the owner's `data/` folder; encrypt the disk or the backup (open question).
- The chat's web search (ADR-016) is the one path that can put words on the internet, and it is fenced: a question is
  searched only if it carries no health word, no medication name and no two-digit number, and the query is the question
  itself — no name, no age, no history, no context. The screen says in one line, above the box, that a general question
  leaves the house.

## 5. Human-in-the-loop
The photo feature stores pictures and reads nothing out of them (ADR-011). The voice assistant (ADR-014) turns a short
recording into text on the owner's own server, but it only ever chooses one of a closed set of intents and answers from
templates: it **reads back what is logged and writes nothing**, so a misheard sentence cannot become a dose or a
reading. Logging stays a tap on a screen.

**5.0 The voice assistant never advises.** It says the next dose time and the last logged reading, and nothing else
about her health. A question that asks the app to decide something clinical (what to take, how much, whether to stop,
what a symptom means) is answered by pointing at the doctor or pharmacist, and an urgent-sounding sentence is answered
by pointing at her daughter and the doctor. No answer may contain a dose, a strength or a unit; `voice.is_safe_answer()`
enforces it and a test covers every template. A low-confidence recognition produces "I did not hear you", never a
guess. The chat (ADR-016) is the same rule with a keyboard: `chat.refusal()` refuses a medical, dose or number
question on the server before a search query exists, and the phone refuses them too when the server is unreachable, so
a question about a symptom is never answered — not by a template, not by a web page. The rules below still apply the day anything *extracts* a value from an image or from speech and offers it for
saving.
Any value or medication extracted by OCR/VLM/voice must be shown to a human next to the source image and confirmed before it is saved. Low confidence (< 0.85) or out-of-range → reject and ask for manual entry.

**5.1 The photo is shown beside the number, always.** Any number the app offers from a photograph is displayed with
that photograph on the same screen - not a thumbnail behind a tap, not a number that survives the photo being removed.
This is already done for the confirm step of a CRITICAL reading (`web/src/app.js`, `readingScreen`): the numbers being
confirmed are shown back with the photo she took, because she is the check on the number and cannot be that check on a
number she cannot see next to the display it came from. A reading that came from a photo is never shown without it.

**5.3 A state on the display is recorded, never interpreted.** A meter can show `Lo`, `Hi`, a ketone flag or an error
code instead of a number. When it does, the app records that the display showed it and nothing else: it does not say
what the value is, does not say what it means, and does not turn it into advice. What `Lo` or the ketone flag means for
this person is for the family and the doctor (the thresholds behind them are not published for the GLM-74 - see
`docs/eval/mom-meters/devices.md`).

**5.4 A unit is decided, never assumed.** The GLM-74 shows mg/dL or mmol/L, and the same digits mean very different
things in the two: 5.6 mmol/L is 101 mg/dL, so assuming the wrong one is a factor-of-eighteen error that would be
believed. The unit printed on the display is the only reliable signal; where it cannot be read, the reading is refused
rather than assumed to be mg/dL (`decideUnit()` in `web/src/vision/models.js`).

**5.5 The unit on the display and the unit in the app's settings must agree.** The app knows which unit the family
set the meter to; the display says which unit it is showing. If the two disagree, one of them is wrong and the reading
is refused rather than resolved by picking one. Same shape as the kind check in 5.4: information the app already has,
used only to remove a reading.

**5.2 The app never computes, suggests or adjusts a dose.** It reads a display and logs the reading. It does not turn
a glucose value into insulin units, a sliding scale, a correction or a "take one more", and it does not suggest a
medication change because of a reading. Dose times and amounts are entered by the caregiver and never derived from a
measurement, a photo or a threshold. Alerts say that a reading is outside the family's thresholds and that the doctor
should be asked; they never say what to take. This restates AGENTS.md 2 (no medical advice generation) for the reading
path specifically, because a photo reader is the feature that would make a computed dose look authoritative.
