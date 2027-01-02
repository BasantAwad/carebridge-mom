# UI/UX Design System — CareBridge Mom

Applies the principles of the vendored skill `.claude/skills/mobile-app-ui-design/` (Health/Wellness conventions, 8-point grid, 60/30/10 colour, peak-end emotional design, thumb-zone actions, designed empty states) **adapted to an elderly user**. Where the skill and this repo disagree, **`AGENTS.md` and this file win**.

## Overrides of the upstream skill (and why)
| Upstream skill says | Here | Reason |
|---|---|---|
| React + Tailwind + Lucide + Recharts, CDN-friendly | Vanilla CSS variables + hand-written inline SVG icons | AGENTS.md §2: no framework, no CDN, no new deps |
| Tap targets ≥ 44 pt | **≥ 64 px** (primary actions ≥ 72 px) | Elderly motor/vision needs |
| Text hierarchy via 60–80 % opacity | Muted text must still reach **≥ 7:1** | WCAG AAA is a project requirement |
| Glassmorphism, blur, glows, gradients | **Not used**; soft tinted shadows only | Legibility, low-end devices |
| Max 4 font sizes | Body 20 px minimum; scale 20/24/28/36 × user size setting | Same intent |
| Ambient / low-contrast (sleep apps) | Never low-contrast | Safety |
| Suggest ASO Shots / store publishing | Ignored | App is never published (ADR-001) |

## Principles in use
1. **One thing first:** home opens with a friendly greeting + the *next dose* card + today's progress ring.
2. **Thumb zone:** primary actions are big tiles in the lower part of the screen; Emergency is a full-width button at the bottom.
3. **Peak-end:** when every dose of the day is taken the app celebrates (gentle animation + warm copy). Animations are disabled under `prefers-reduced-motion`.
4. **Friendly Egyptian Arabic copy** ("صباح الخير يا ماما"); addresses the mother by a name the caregiver/mother can set.
5. **Designed empty states** with guidance instead of blank screens.
6. **Never rely on colour alone:** every status has an icon and a word.
7. **Customisable per device:** theme (Light / Warm / Dark), accent colour (6), text size (3), mother's name. Stored in `localStorage` (`cbm_ui`); never sent to the server. The one exception is the morning line's on/off switch, which *is* sent (a queued `greeting_pref` event) because the server has to stop pushing it.
8. **One warm line, never a task:** the morning line (ADR-009) sits under the greeting as a soft `accent-soft` card with no button, no badge and no icon, so it cannot read as a question. It is the only text on the home screen that is not an action or a status.

## Tokens
- Spacing (8-pt grid): `--s1 4px, --s2 8px, --s3 12px, --s4 16px, --s6 24px, --s8 32px`.
- Radius: cards 24 px, tiles 24 px, pills 999 px. Shadows: soft, tinted from the text colour at ≤ 12 % alpha.
- Type: body `--fs` (20/24/28 px by setting); h1 1.4×; hero numbers 1.8×.
- **Contrast is enforced by tests** (`web/tests/theme.test.js`): every theme's text/muted/ok/warn/danger vs bg & card, and every accent's on-accent text, must be ≥ 7:1 (WCAG AAA). Add a colour → the test tells you if it fails.
- Correction recorded 2026-12-30: the earlier green `#0b6e3f` was only 6.3:1 (AA), so the previous "AAA" claim was wrong; tokens were darkened and are now tested.

## Rules for adding UI
- All strings in `web/src/i18n.js` (ar-EG, RTL). No hard-coded text in components.
- Use tokens/classes from `styles.css`; no new inline colours.
- Every new screen needs: loading/empty/error state, ≥ 64 px targets, icon + text, works at the "extra large" text setting without horizontal scroll.
- Visual check: run `tools/e2e_smoke.py` and look at the screenshots it writes to `/tmp/cbm-shots/`.

## Feedback, charts (added 2026-12-30)
- Toast (`dom.js`, `role=status`) confirms saves; it is never the only signal for anything critical.
- Charts are hand-written SVG (`chart.js`, no library): two series differ by line style, not colour alone; threshold lines are dashed; day-part bars always print the number. Axis text is 11 px (open question: legibility on phones).
- Critical readings get a neutral "is the number correct?" step. No advice text until the physician approves wording (SAFETY §2.5).
