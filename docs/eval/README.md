# Reading a meter display — what is measured, and how to measure it again

`tools/vision/` is the harness; `web/src/vision/` is the reader the phone runs. Nothing here is a demo: the harness
runs the shipped decoder over a folder of photos and scores it with `tools/eval_ocr.py` (the P3-0 harness), which
reports **exact match, abstain rate and confident-error rate** separately. A confident error is the number that
matters: a reading the app offers and gets wrong.

## Running it

```bash
# 1. photos -> raw grayscale (the one thing the phone's canvas would have done)
python tools/vision/prep_images.py PHOTOS_DIR /tmp/eval/pgm
# 2. the shipped decoder reads them
node tools/vision/eval_vision.mjs /tmp/eval/pgm --out /tmp/eval/predictions.json
# 3. score against the hand-checked answers
python tools/eval_ocr.py PHOTOS_DIR/labels.json /tmp/eval/predictions.json
```

`labels.json` has the same shape as `docs/eval/labels.template.json`:

```json
{ "IMG_0001.jpg": { "kind": "BP", "sys": 128, "dia": 82, "pulse": 71 },
  "IMG_0002.jpg": { "kind": "G", "glucose": 104 } }
```

**The folder that counts is her mother's own photos**: one photo per file, the numbers written down beside it. The
reader must be re-measured on that folder before it is trusted, because every number below was measured on something
else.

## What has been measured so far (2027-01-02)

| set | photos | read | exact | confident errors |
| --- | --- | --- | --- | --- |
| clean renders of an Omron-style monitor and a glucose meter | 3 | 3 | 3 | 0 |
| simulated captures, mild degradation (`--severity mild`, seed 21) | 20 | 13 | 9 | 0 |
| simulated captures, heavy degradation (seed 11) | 40 | 3 | 2 | 0 |
| real photographs of real meters (Wikimedia Commons, CC BY-SA) | 4 | 0 | 0 | 0 |
| her mother's meters (`mom-meters/`, real photographs of this family's meters) | 8 | 0 | 0 | 0 |
| the same four sets, read by the learned digit classifier (`--reader learned`) | 68 | 7 | 0 | 3 |

Read that table honestly:

- **Clean, well-framed displays are read correctly.** That is the case the app is designed for (she fills the frame with
  the display) and it is the only case with enough evidence to call working.
- **On a mild simulation of a careful photo, five of five glucose meters are read exactly**, and four of five
  monitors are read completely. The fifth monitor loses its diastolic and pulse rows: the three rows of a monitor are
  close together and a bright patch welds two of them into one band. That is the next bug to fix, and it is why a
  partial pressure reading is reported as a confident error by the harness rather than as an abstention.
- **The heavy set is a stress test, not a photograph.** It adds tilt, glare, blur, noise, exposure drift and JPEG
  artefacts. The reader abstains on almost all of it, which is safe but not useful.
- **Real photographs are not read at all yet.** All four are product photos where the meter is a small part of a scene;
  the panel finder locates the display but the digit segmentation then fails.
- **No wrong number in any of the 67 photos measured.** The one wrong answer earlier in the day - a monitor read as
  glucose because the harness let the photo decide the kind - is gone: a second number of a similar size now means
  "this is not a glucose meter", and a monitor whose rows merge now abstains rather than offering half a reading.

**Her mother's meters are now the test set, and the reader reads none of the eight.** It abstains on all of them,
including the seven that show a number, so the abstention is safe but useless. `mom-meters/README.md` records what
each photo shows and the three reasons the pipeline fails on a real photograph (the panel finder returns the table,
the digits are 10-25 degrees off level, and a backlit LCD puts three tones in one crop).

**Verdict: not ready to be trusted with a real reading.** The abstention behaviour is right (a wrong glucose number is
worse than none, SAFETY.md 5) and the harness is finished, but the read rate on real photos is 0 and that is the work
that remains.

## The learned digit classifier (2027-01-02, third run)

`--reader learned` runs the stage that was built to replace the seven-segment grid: a band-passed ink map, rows of ink,
a searched pitch, and a small MLP over a 16x24 cell patch with an explicit unsure class (`web/src/vision/digitnet.js`,
weights in `digit_weights.js`, trained by `tools/vision/train_digit_mlp.mjs` on simulated cells only).

| set | reader | read | exact | abstained | confident errors |
| --- | --- | --- | --- | --- | --- |
| mild simulation, 20 | grid (shipped) | 11 | 9 | 9 | 0 |
| mild simulation, 20 | learned | 3 | 0 | 17 | 0 |
| heavy simulation, 40 | grid (shipped) | 1 | 0 | 39 | 0 |
| heavy simulation, 40 | learned | 3 | 0 | 37 | 2 |
| her mother's photographs, 8 | grid (shipped) | 0 | 0 | 8 | 0 |
| her mother's photographs, 8 | learned | 1 | 0 | 7 | **1** |

It is not switched on. `readDisplay()` still defaults to the grid decoder, because the learned stage produced a
confident wrong number on a real photograph (61 for a display reading 10) and the shipped one produced none.
`docs/eval/mom-meters/README.md` records the build, the numbers and what still fails, and the reasons are not
parameter tuning: the classifier's own accept rate at the 0.85 floor is 43% on a held-out split of its own training
distribution, and a cell holding two half digits is the mistake it makes.

## The grid front end with the classifier scoring the cells (`--reader hybrid`)

`--reader hybrid` keeps everything about the grid decoder that works on a simulated capture - the panel, the rotation,
the shear, the searched pitch, the cell grid - and swaps only the last step: a cell is judged by the learned classifier
instead of by which of seven bars are lit. It also refuses a layout whose cells have no near-empty column between them,
which is the shape a pitch that puts a glyph and a half in every cell takes.

Measured with the form's kind known, which is how the app runs (the screen already asks ضغط or سكر):

| set | reader | read | exact | abstained | confident errors |
| --- | --- | --- | --- | --- | --- |
| mild simulation, 20 | grid | 11 | 9 | 9 | 0 |
| mild simulation, 20 | hybrid | 14 | 9 | 6 | **2** |
| her mother's photographs, 8 | grid | 0 | 0 | 8 | 0 |
| her mother's photographs, 8 | hybrid | 0 | 0 | 8 | 0 |

The classifier buys recall on the simulated set and costs safety on it: same number exact, two numbers wrong that the
grid decoder refused. The two are a monitor whose three rows collapsed into one line, so the pulse was offered as a
glucose value, and a three-digit glucose reading read as a two-digit one. Neither is a threshold problem; both are the
cell layout. **It is not switched on either**, and `readDisplay()` still defaults to the grid decoder.

**A mmol/L meter is not supported by any of these readers yet.** None of them reads the decimal point, and a missed dot
turns 1.5 into 15 - a wrong number by another route. The grid decoder has a dot rule; the learned stage does not, and
the hybrid inherits the grid decoder's. Until the dot is measured, a meter set to mmol/L must not be read by this code.

## The classifier's own precision, and where it stops (2027-01-02, fourth run)

The stage is only as good as "when it says a digit, that digit is right". Measured on a held-out split of its own
simulated cells (split by rendered cell, never by crop, so no crop of a cell is on both sides), at the shipped 0.85
floor:

| patch | hidden | cells | epochs | coverage at 0.85 | precision at 0.85 | precision at 0.90 | precision at 0.95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 16x24 | 32 | 6 000 | 30 | 0.403 | 0.945 | 0.918 | 0.940 |
| 16x24 | 48 | 12 000 | 22 | 0.467 | 0.980 | 0.989 | 0.990 |
| 16x24 | 48 | 12 000 | 32 | 0.513 | 0.971 | 0.982 | 0.989 |
| 20x28 | 48 | 12 000 | 18 | 0.534 | 0.982 | 0.992 | 0.993 |

More capacity and more pixels buy *coverage* (40% -> 53% of digits accepted) and almost nothing in precision: it sits
at about 98% whatever the net. Precision only rises by accepting less: 99.2% at a 0.90 acceptance, 99.3% at 0.95,
100% at 0.98 with 17% coverage. **So the ceiling is the training set, not the network**: to accept 99.5% correctly at
0.85 the data has to be better (more cells, more of the cases that are confusable at low contrast), not the model
bigger. That is worth saying plainly before another round is spent on architecture.

The reader also asks each cell a second and third time at boxes a few percent away and refuses a digit whose answer
moves (`scoreCellAgreed`). With that, the confident-error count goes to zero on all three sets and so does almost all
of the reading:

| set | reader | read | exact | abstained | confident errors |
| --- | --- | --- | --- | --- | --- |
| mild simulation, 20 | grid | 11 | 9 | 9 | 0 |
| mild simulation, 20 | hybrid, agreed | 2 | 2 | 18 | 0 |
| her mother's photographs, 8 | grid | 0 | 0 | 8 | 0 |
| her mother's photographs, 8 | hybrid, agreed | 0 | 0 | 8 | 0 |

Safe and useless is the honest description, and it is the same place the grid decoder is on the photographs - with a
worse read rate on the simulated set than the grid decoder has. That is why nothing here is switched on.

## Does the confusable-pairs data help? (measured, and it does not)

Same seed, same 6 000-cell budget, same 14 epochs, same net; the only difference is whether a fifth of the budget is
spent on the pairs that differ by one bar, drawn at the faint and the strong end of the contrast range
(`--pair-share 0.20` against `--pair-share 0`):

| cells | pairs | coverage at 0.85 | precision at 0.85 | precision at 0.90 | precision at 0.95 |
| --- | --- | --- | --- | --- | --- |
| 8 400 | yes | 0.370 | 0.982 | 0.990 | 0.996 |
| 6 032 | no | 0.273 | **0.996** | 0.994 | 1.000 |

The pairs buy coverage and cost precision: teaching the net on the hardest contrast cases makes it commit where it
should abstain. Precision above 99.5% at the 0.85 floor is reachable only by accepting about a quarter of the digits,
and a number is only read when *every* cell in it is accepted, so at that coverage a three-digit reading survives about
2% of the time. **That is the honest ceiling**: on this training set, precision at a useful coverage is not available,
and the model is not the limit - the data is.

## The guide box (built, unmeasured)

`web/src/vision/guide.js` is the crop-to-box input mode: `guideBox()` is a centred rectangle a little wider than tall,
`cropToBox()` carries the pixels inside it and nothing else, and `readGuide()` crops and then reads, so a reader handed
a guide-box photo cannot see anything outside the frame she aligned. It returns `measured: false` and every number it
produces is unmeasured until there are photographs actually taken through a box - the eight are automatic-path photos
and say nothing about this mode. The automatic path is untouched and is still what the eight are measured with.

**Platform constraint, and it decides the shape of the feature.** The app opens the phone's own camera
(`<input capture="environment">`, ADR-011), and a native camera cannot be given an overlay, so "draw the box on the
camera screen" has two possible meanings and they are not the same work:

1. **Crop after the shot.** She takes the photo as she does today; the app then shows it with a movable frame she
   positions over the display, and the reader gets that crop. Works on every phone the app supports, no new permission,
   no new platform risk. Costs one extra step per photo.
2. **An in-app camera.** `getUserMedia` in a `<video>` with the box drawn over it, so she frames it live. Closer to what
   was asked for, but it is a new capability in a Home Screen web app, and this project's rule is not to promise a
   platform behaviour that has not been verified on her phone (AGENTS.md 5). It would need verifying on her iPhone
   before it could be relied on.

Nothing here claims a number from either until photographs exist.

## The saturation channel (built behind a flag, and it earns nothing yet)

`prep_images.py` now writes a `<name>.sat.pgm` beside every luminance file, `eval_vision.mjs --saturation` hands it to
the reader, and `panels()` scores a candidate on how far its interior saturation sits from the frame's (in either
direction, because a backlit LCD is the most saturated thing in its frame and a reflective monitor the least). Measured
on the eight photographs, with and without:

| reader | saturation | read | exact | abstained | confident errors |
| --- | --- | --- | --- | --- | --- |
| hybrid | off | 0 | 0 | 8 | 0 |
| hybrid | on | 0 | 0 | 8 | 0 |
| learned | off | 1 | 0 | 7 | 1 |
| learned | on | 1 | 0 | 7 | 1 |

No change, because on these photographs neither reader gets as far as the panel: the crop it chooses is wrong either
way. So the cue is recorded as measured-and-unproven, it stays behind the flag, and nothing in the shipped path uses it.
It is the one thing here that a guide-box photograph would let us judge properly, since then the crop is known and the
question is only about the digits.

Also worth recording: the free-standing `learned` stage now returns a *pressure* reading on a photograph whose label is
a glucose value, and `tools/eval_ocr.py` raises on that rather than counting it. That is one more reason it is not the
default, and the harness needs to count a kind mismatch as a confident error instead of crashing before the guide-box
batch arrives.
