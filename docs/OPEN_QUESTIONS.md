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
- [ ] The chat's search route is a self-hosted SearXNG in `docker-compose.yml` (ADR-016): no key, no per-query cost, a
  few hundred MB of RAM on the server machine. Is that machine happy running one more container, and is it acceptable
  that a general question — never one about her health — leaves the house to the search engines SearXNG queries?

## On her phone (ADR-010 / ADR-011 / ADR-012)
- [ ] Does tapping the red tile on the **installed** app open the Phone app with the number set in الإعدادات on her phone (or written in from the optional `CAREGIVER_PHONE` secret), and does iOS show its own confirm? (In Safari and from the Home Screen icon — they can differ.)
- [ ] Does the SOS tile still reach the server with no connection problems, and does the toast say the honest thing when it cannot?
- [ ] Does she use the chat, and does the microphone inside it work in the installed Home Screen app (iOS 27.3.1):
  the permission prompt, an 8 s clip, the transcription landing in the box? Not verified on a device.
- [ ] Do the chat's own answers (next dose, today's progress, last reading) match what the home screen shows, at normal,
  large and extra-large text? Does the keyboard cover the box on her phone?
- [ ] Does «صوّر» open the camera **directly** from the installed app (not the Photo Library menu), and does «من الصور» show Photo Library / Take Photo / Choose File?
- [ ] Do the photos survive a week of not opening the app (an installed Home Screen app is exempt from Safari's 7-day storage cap, but confirm), and does "Clear website data" wipe them as expected?
- [ ] Voice (ADR-014), on her **installed** app: does the record button produce a clip at all, and does iOS show the
      microphone prompt every launch as WebKit 327237 says? Does the answer come out loud (`speechSynthesis` with an
      Arabic voice), or does it need the «اسمعي الرد تاني» button each time? Is 8 s enough for how she speaks?
- [ ] Voice: does she agree to the recording going to the family's server, in those words? The consent card is the
      place she says yes, and it can be withdrawn by clearing the app's storage.
- [ ] Voice: if Apple's `webkitSpeechRecognition` does turn out to work in her installed app, is the owner willing to
      trade "the audio goes to Apple" for a slightly faster answer? ADR-014 chose the server; this is her call to
      revisit, not the agent's.

## For the owner — voice (ADR-014)
- [ ] **Which engine?** `faster-whisper small` (MIT, shipped default) or `ehabnegm/Midad` (CC-BY-4.0 — better on
      Egyptian Arabic, 73 MB, faster, but not an OSI licence, so `AGENTS.md` §2 forbids it as a default). One line in
      an ADR if she says yes to Midad.
- [ ] **How fast is it on the actual machine?** Time one 8 s clip on the host that runs `docker compose`. If it is
      slower than ~3 s, drop `CBM_ASR_MODEL` to `base`; if the host has ≥8 GB free, `medium` is the next step up.

## Technical `TODO(verify)`
- [ ] Voice: measure transcription time and peak RAM on the real host for `small` int8 (and `base`), and record both
      numbers in ADR-014.
- [ ] Voice: the Egyptian eval set P3-0 asks for (≥30 clips of her own speech with ground truth) still does not exist.
      Until it does, the accuracy claim for this deployment is Whisper's published Arabic WER, not ours.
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

## Pending decisions
- [x] **A camera tile on the home screen** — built as shape (2): «صوّر القياس» beside «تسجيل قياس», the tap opens the camera and the shot lands on the reading form with the photo attached; no value is guessed from a picture (ADR-015). ⬜ Not yet tapped on her iPhone: does the camera open from the tile, and does the photo come back to the form.
