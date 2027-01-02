# The family's own meters — where the real-photo set lives

The meter reader is measured on eight real photographs of this family's own meters: seven of a 3G glucose meter
(model GLM-74, backlit red or orange LCD, photographed at an angle on a table) and two of an Omron M2 Basic
(HEM-7120-E).

**Those photographs are not in this repository, and must not be.** They are a real person's health readings, so they
live in a separate private repository, `BasantAwad/carebridge-fixtures`, together with their hand-written labels and
their own README. Nothing in this repository depends on them: the public test suites do not read them, and the
harness takes a folder and a labels file as arguments.

## Running the measurement

```bash
git clone git@github.com:BasantAwad/carebridge-fixtures.git ~/carebridge-fixtures
cd carebridge-mom
python tools/vision/prep_images.py ~/carebridge-fixtures /tmp/mom/pgm
node tools/vision/eval_vision.mjs /tmp/mom/pgm ~/carebridge-fixtures/labels.json
node tools/vision/eval_vision.mjs /tmp/mom/pgm ~/carebridge-fixtures/labels.json --reader learned
```

## What the set is for

The synthetic sets are the regression check; this is the only set that says whether the reader works on a photograph
a person actually took. Every reading it has produced so far, and every wrong number it has produced, is recorded in
`docs/eval/README.md` with the commit that produced it.

The rules that follow from what these photographs are:

- Never commit them here, in any form, including as a test fixture, a screenshot, a crop or an example.
- Never use them as a demo or in a build artifact.
- The labels are ground truth written by hand from the image, and the two travel together: a photograph without its
  label measures nothing.
- Do not add more of this family's photographs without asking the family again.

The device facts that came out of identifying the two meters, with their sources, are in `devices.md` beside this file.
