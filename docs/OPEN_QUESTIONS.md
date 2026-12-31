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
- [ ] Doctor-summary footnote (`trajectory.note`) is English; translate before showing it to a non-English-reading doctor/family.
- [ ] Chart axis labels are 11 px; check legibility on mom's phone at the larger text sizes (charts are caregiver-only).
- [ ] ntfy `Title` RFC-2047 header for Arabic: verify rendering on both phones.
