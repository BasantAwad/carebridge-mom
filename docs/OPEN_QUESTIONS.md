# Open Questions (agents: append here instead of guessing)

## For the physician
- [ ] Sign off or change every threshold in `shared/thresholds.default.json` (SAFETY.md §1).
- [ ] Glucose rule when meal context is unknown (SAFETY.md §2.1).
- [ ] Is DIA < 60 alone a CRITICAL_LOW alert for this patient?
- [ ] Approved Arabic wording for the hypoglycemia prompt and for reading feedback (`i18n.js` `sev`).
- [ ] Personalised thresholds for this patient (LVH, current regimen).

## For the owner
- [x] Free HTTPS path: Tailscale Funnel chosen as recommended (verified in DEPLOY_FREE.md); owner to confirm.
- [ ] Is a PC/laptop available 24/7 at home for the server?
- [ ] Mom's phone model/OS version (iPhone ≥ 16.4 needed for Web Push)? Caregiver Samsung model/One UI version?
- [ ] Prescription brand names to seed (verified from the actual boxes).

## Technical `TODO(verify)`
- [ ] Current ntfy self-hosting + iOS push (upstream) setup, from ntfy docs.
- [ ] Current free-tier terms of any tunnel service chosen.
- [ ] Web Push: generate keys with `tools/gen_vapid.py`, then confirm a reminder arrives on mom's installed PWA (iPhone ≥ 16.4 / Android) and that the device tolerates being asleep.
- [ ] Is `CBM_STALE_HOURS=24` a good default? (mom may not open the app daily)
- [ ] Arabic voice for read-aloud exists on mom's phone?
- [ ] Docker image/compose in this repo have **not** been built or run yet (no Docker daemon during scaffolding).
- [ ] PWA not yet tested on a real iPhone or Samsung device.
- [ ] Dose alarm on the real phones (ADR-008): does the siren play after one tap on her iPhone, does the Android notification vibrate with the app closed, and does iOS silent mode mute the T+0 push as the README says?
- [ ] Does her phone keep the app's timers running in the background long enough for a late alarm, or does it need the push (Samsung One UI battery optimisation)?
- [ ] Chart axis labels are 13 px (caregiver only); confirm legibility on the real phone.
- [ ] ntfy `Title` RFC-2047 header for Arabic: verify rendering on both phones.
