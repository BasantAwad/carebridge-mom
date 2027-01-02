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
