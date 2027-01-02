# The two meters, and what is confirmed about them

The family identified both devices from photographs of their backs (2027-01-02). Knowing the model turns several
guesses into facts: how many digits a display can show, whether a decimal point can appear, what a state like `Lo`
means, and how many rows of numbers to expect. The reader consults this as a profile (`web/src/vision/models.js`)
before it decides how many cells to look for. An unidentified meter gets the generic profile, which rules nothing out.

Every fact below carries where it comes from. Where nothing authoritative was found, it says so rather than filling the
gap from memory.

## Glucose meter: 3G, model GLM-74

Sold in Egypt under the 3G brand; made by Qingdao YASEE BioMedical as the **GLM-74**. The family's unit carries the 3G
logo, a serial ((serial removed)), CE 0197 and 2x AAA.

| fact | source | confidence |
| --- | --- | --- |
| Measuring range **20-600 mg/dL or 1.1-33.3 mmol/L** | YASEE's own product page, https://www.yasee-med.cn/product/blood-glucose-meter/glm-74-blood-glucose-meter/ ("Measuring Range: 20 - 600 mg/dL or 1.1 - 33.3 mmol/L") | manufacturer |
| Both units are supported by the meter, not one of them | same line: the two ranges are given for the same model | manufacturer |
| 0.8 uL sample, 5 s, 180 memories with date and time, 2x AAA, automatic coding | same page, technical parameters table | manufacturer |
| The model and maker are the same device as the family's | https://www.jianke.com/product/896543.html lists GLM-74, maker 青岛雅斯生物科技有限公司 (Qingdao YASEE), registration 鲁械注准20152220304 | corroborating |
| The display draws a large **3-digit** field, the unit `mg/dL`, a **Keto** flag, a date/time line above the number, and a `Lo` screen with no number | the family's own photographs, `docs/eval/mom-meters/1000303499.jpg`, `1000303501.jpg`, `1000303498.jpg` | photographs |
| `Lo` is a state, not a number: below the meter's range there is no number to read | the photograph `1000303498.jpg` shows `Lo` where the others show digits | photographs |
| The decimal point appears **only in mmol/L mode** | follows from the two published ranges: mg/dL values in 20-600 are whole numbers, mmol/L values in 1.1-33.3 need one decimal. No source states it. | **inference** |

### What could not be confirmed

- **The GLM-74's own user manual is not published.** YASEE's support page
  (https://www.yasee-med.cn/support/) offers manuals for the GLM-73, GLM-76 and GLM-77 and not for the GLM-74 (checked
  2027-01-02). The GLM-76 manual that *is* published describes a different meter (8 s, 3 V lithium cell), so nothing in
  it is used as evidence about the GLM-74.
- **The thresholds behind `Lo`, `Hi` and the ketone flag** are therefore unknown. The display shows them; what value
  triggers them is not confirmed by any source read here.
- **A reseller page contradicts the manufacturer.** https://medicalstore-eg.com/en/shop/3g-blood-glucose-meter/ gives
  "0.6 to 33.3 mmol/L", "3 seconds" and "0.3 microliters", which do not match YASEE's own table for the GLM-74. The
  manufacturer's numbers are used and the reseller's are recorded here only so the discrepancy is not rediscovered.

## Blood pressure monitor: Omron M2 Basic, model HEM-7120-E

| fact | source | confidence |
| --- | --- | --- |
| Three stacked rows: systolic, diastolic, pulse | the family's photographs `1000303503.jpg`, `1000303505.jpg` | photographs |
| No decimal point anywhere on the display | same photographs | photographs |
| A reading is 3 digits over 3 digits, with a 2-digit pulse in the photographs taken | same photographs | photographs |

## What the profile changes in the reader

`web/src/vision/models.js` gives each model a maximum and minimum digit count, whether a dot is possible, how many rows
of numbers to expect, and which states (`Lo`, `Hi`, ketone, `E`) are not numbers. The reader uses the digit cap to stop
the layout search building a number the meter cannot show (`--model GLM-74`), and `modelRefusal()` rules a finished
reading out when the model says it is impossible: four digits on a GLM-74, a single digit on a GLM-74, a dot on a
display that never shows one, or a pressure from a glucose meter. It can only ever *remove* a reading, never add one,
so a wrong profile can cost a reading and cannot invent a number.
