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
- [x] Mom's phone model/OS version (iPhone ≥ 16.4 needed for Web Push)? **iPhone 11, iOS 27.3.1** (read from the About screen, 2027-01-02). The PWA must be installed to the Home Screen for any push, the alarm included.
- [x] Morning hour for the line: **12:00 local**, chosen by her daughter (2027-01-02). Revisit if it lands at a bad moment for her mother.
- [ ] Does a 12:00 line still read as a morning greeting to her mother, or should the word «الصبح» in the settings card change?
- [ ] Prescription brand names to seed (verified from the actual boxes).

## On her phone (ADR-010 / ADR-011 / ADR-012)
- [ ] Does tapping the red tile on the **installed** app open the Phone app with the number set in الإعدادات on her phone (or written in from the optional `CAREGIVER_PHONE` secret), and does iOS show its own confirm? (In Safari and from the Home Screen icon — they can differ.)
- [ ] Does the SOS tile still reach the server with no connection problems, and does the toast say the honest thing when it cannot?
- [ ] Does «صوّر» open the camera **directly** from the installed app (not the Photo Library menu), and does «من الصور» show Photo Library / Take Photo / Choose File?
- [ ] Do the photos survive a week of not opening the app (an installed Home Screen app is exempt from Safari's 7-day storage cap, but confirm), and does "Clear website data" wipe them as expected?
- [ ] Voice: nothing to test — the tile is gone. If it ever comes back it comes back through the owner's server (ADR-012), and the microphone must never be requested by a page that cannot use it.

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
- [ ] The morning line on her iPhone (ADR-009): does a pushed line arrive on the installed PWA, does the silent switch mute it as expected, and does it group under رعاية ماما rather than stacking 12 separate banners over a fortnight?
- [ ] Does the greeting ever land while the app is in the foreground on iOS (where the service worker shows it too)? If it looks like a duplicate of the on-screen line, suppress the push whenever the device heartbeat is fresh — the code already skips the push after a morning heartbeat, so this is only about a phone that polls from the background.
- [ ] The bank's Egyptian register: is «ست الكل» / «ست البيت» right for her, or does the family use another word? (Owner's call, one line in `shared/greetings.json`.)
