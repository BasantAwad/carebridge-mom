"""Generate photographic simulations of meter displays, for measuring the reader before the family's own photos exist.

This is a SIMULATION, not evidence about real photographs. It exists so the decoder can be developed and regression-
tested against known values at scale, and so every failure mode (glare, blur, tilt, dim light, a sideways meter) is
covered by name. `docs/eval/README.md` says plainly which numbers come from here and which come from real photos.

Two modes:

  * panel mode (default) - a whole meter on a table, one photo per file: what the app is handed.
  * `--digit-cells DIR` - one glyph per image with its cell box in labels.json: the training set for the learned digit
    classifier (`tools/vision/train_digit_mlp.mjs`). The degradation is matched to the family's own photographs: a
    backlit LCD's colour cast (red, orange, amber) or a reflective grey-green one, bloom round the lit segments, an
    uneven backlight, glare, blur, noise, JPEG. It is generated from the *look* of those photographs, never fitted to
    their readings - the eight photographs are a holdout and are never rendered from or trained on.

Usage: python tools/vision/make_synthetic.py OUT_DIR [--count N] [--seed S] [--severity mild|normal|heavy]
       python tools/vision/make_synthetic.py --digit-cells OUT_DIR [--count N] [--seed S]
Writes OUT_DIR/<name>.jpg plus OUT_DIR/labels.json (the ground truth, in tools/eval_ocr.py's shape), and in digit-cell
mode also OUT_DIR/<name>.pgm, which is the same image after the JPEG round trip and the luma conversion the reader
sees - the trainer reads those, so training and inference share one definition of "the pixels".
Requires Pillow.
"""
import argparse
import io
import json
import math
import random
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

# Seven-segment geometry: each bar is a hexagon laid along its side of the cell.
SEGMENTS = {
    "0": "abcdef", "1": "bc", "2": "abdeg", "3": "abcdg", "4": "bcfg",
    "5": "acdfg", "6": "acdefg", "7": "abc", "8": "abcdefg", "9": "abcdfg",
}


def seg_polygon(name, x, y, w, h, t):
    """The hexagon of one bar, in cell-local pixels."""
    m = t / 2.0
    if name == "a":
        return [(x + m, y), (x + w - m, y), (x + w - t, y + m), (x + w - m, y + t), (x + m, y + t), (x + t, y + m)]
    if name == "g":
        return [(x + m, y + h / 2), (x + t, y + h / 2 - m), (x + w - t, y + h / 2 - m), (x + w - m, y + h / 2),
                (x + w - t, y + h / 2 + m), (x + t, y + h / 2 + m)]
    if name == "d":
        return [(x + m, y + h), (x + w - m, y + h), (x + w - t, y + h - m), (x + w - m, y + h - t), (x + m, y + h - t), (x + t, y + h - m)]
    if name == "f":
        return [(x, y + m), (x + m, y), (x + t, y + m), (x + t, y + h / 2 - m), (x + m, y + h / 2), (x, y + h / 2 - m)]
    if name == "b":
        return [(x + w, y + m), (x + w - m, y), (x + w - t, y + m), (x + w - t, y + h / 2 - m), (x + w - m, y + h / 2), (x + w, y + h / 2 - m)]
    if name == "e":
        return [(x, y + h / 2 + m), (x + m, y + h / 2), (x + t, y + h / 2 + m), (x + t, y + h - m), (x + m, y + h), (x, y + h - m)]
    if name == "c":
        return [(x + w, y + h / 2 + m), (x + w - m, y + h / 2), (x + w - t, y + h / 2 + m), (x + w - t, y + h - m), (x + w - m, y + h), (x + w, y + h - m)]
    raise KeyError(name)


def draw_digit(d, ch, x, y, w, h, t, ink, ghost):
    """One seven-segment digit. `ghost` is the faint colour of an unlit bar (real LCDs show them)."""
    lit = SEGMENTS[ch]
    for name in "abcdefg":
        poly = seg_polygon(name, x, y, w, h, t)
        d.polygon(poly, fill=ink if name in lit else ghost)


def text_w(font, s):
    box = font.getbbox(s)
    return box[2] - box[0], box[3] - box[1]


def lcd_panel(size, bg, ink, ghost):
    img = Image.new("RGB", size, bg)
    return img


def render_bp(rng, W=900, H=600):
    """An Omron-style monitor: SYS on top, DIA under it, pulse to the side, small labels."""
    body = (238, 238, 234) if rng.random() < 0.5 else (232, 236, 232)
    img = Image.new("RGB", (W, H), body)
    d = ImageDraw.Draw(img)
    px, py, pw, ph = int(W * 0.06), int(H * 0.10), int(W * 0.88), int(H * 0.78)
    lcd_bg = rng.choice([(196, 205, 190), (180, 190, 176), (208, 214, 200), (150, 158, 148)])
    d.rounded_rectangle([px, py, px + pw, py + ph], radius=18, fill=lcd_bg)
    ink = tuple(max(0, c - 150) for c in lcd_bg) if rng.random() < 0.5 else (28, 32, 30)
    ghost = tuple(int(c * 0.94 + i * 0.06) for c, i in zip(lcd_bg, ink))
    sys_v = rng.randint(88, 195)
    dia_v = rng.randint(48, min(115, sys_v - 12))
    pulse_v = rng.randint(52, 108)
    font = ImageFont.truetype(FONT, int(ph * 0.075))

    def digits(val, x, y, h, t=None):
        w = int(h * 0.56)
        t = t or max(3, int(h * 0.13))
        for i, ch in enumerate(str(val)):
            draw_digit(d, ch, x + i * int(w * 1.32), y, w, h, t, ink, ghost)
        return x + len(str(val)) * int(w * 1.32)

    y1 = py + int(ph * 0.10)
    h1 = int(ph * 0.30)
    digits(sys_v, px + int(pw * 0.30), y1, h1)
    d.text((px + int(pw * 0.08), y1 + h1 // 3), "SYS", font=font, fill=ink)
    y2 = y1 + int(h1 * 1.25)
    h2 = int(ph * 0.24)
    digits(dia_v, px + int(pw * 0.30), y2, h2)
    d.text((px + int(pw * 0.08), y2 + h2 // 3), "DIA", font=font, fill=ink)
    y3 = y2 + int(h2 * 1.25)
    h3 = int(ph * 0.17)
    digits(pulse_v, px + int(pw * 0.30), y3, h3)
    d.text((px + int(pw * 0.08), y3 + h3 // 3), "PULSE", font=font, fill=ink)
    return img, {"kind": "BP", "sys": sys_v, "dia": dia_v, "pulse": pulse_v}


def render_glucose(rng, W=900, H=600):
    """A glucose meter: one big number, the unit beside it, a small date/time under it."""
    body = rng.choice([(24, 26, 30), (240, 240, 238), (30, 40, 60)])
    img = Image.new("RGB", (W, H), body)
    d = ImageDraw.Draw(img)
    px, py, pw, ph = int(W * 0.08), int(H * 0.12), int(W * 0.84), int(H * 0.62)
    lcd_bg = rng.choice([(186, 198, 178), (205, 210, 196), (170, 180, 172)])
    d.rounded_rectangle([px, py, px + pw, py + ph], radius=14, fill=lcd_bg)
    ink = (26, 30, 28)
    ghost = tuple(int(c * 0.94 + i * 0.06) for c, i in zip(lcd_bg, ink))
    val = rng.choice([rng.randint(58, 320), rng.randint(70, 240)])
    h1 = int(ph * 0.55)
    w1 = int(h1 * 0.56)
    t = max(3, int(h1 * 0.13))
    x = px + int(pw * 0.12)
    for ch in str(val):
        draw_digit(d, ch, x, py + int(ph * 0.10), w1, h1, t, ink, ghost)
        x += int(w1 * 1.30)
    font = ImageFont.truetype(FONT, int(ph * 0.11))
    d.text((x + 12, py + int(ph * 0.30)), "mg/dL", font=font, fill=ink)
    small = ImageFont.truetype(FONT, int(ph * 0.085))
    d.text((px + int(pw * 0.10), py + int(ph * 0.74)), "12:47", font=small, fill=ink)
    return img, {"kind": "G", "glucose": val}


def photograph(img, rng, severity="normal"):
    """Degrade a clean render the way a phone camera in a kitchen does.

    `severity` scales every effect. "mild" is a careful photo of a display that fills the frame; "heavy" is a photo
    taken in a hurry from an angle, in poor light, with a lamp reflecting off the glass.
    """
    k = {"mild": 0.45, "normal": 1.0, "heavy": 1.7}.get(severity, 1.0)
    W, H = img.size
    # tilt: rotate about the centre and zoom in so no corner shows
    ang = rng.uniform(-14, 14) * k
    img = img.rotate(ang, resample=Image.BICUBIC, expand=False, fillcolor=(60, 60, 60))
    # perspective: squeeze one side
    k = rng.uniform(0.0, 0.09) * k
    img = img.transform((W, H), Image.PERSPECTIVE,
                        (1, k * rng.uniform(-1, 1), 0, k * rng.uniform(-1, 1), 1, 0, rng.uniform(-2e-5, 2e-5), 0),
                        resample=Image.BICUBIC, fillcolor=(60, 60, 60))
    # lighting: a bright patch from a window or a lamp
    if rng.random() < 0.75 * k:
        glow = Image.new("L", (W, H), 0)
        gd = ImageDraw.Draw(glow)
        cx, cy = rng.uniform(0, W), rng.uniform(0, H)
        r = rng.uniform(0.18, 0.6) * max(W, H)
        gd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=int(rng.randint(60, 190) * k))
        glow = glow.filter(ImageFilter.GaussianBlur(r * 0.45))
        img = Image.composite(Image.new("RGB", (W, H), (255, 255, 252)), img, glow)
    # blur: focus, hand-shake
    if rng.random() < 0.7 * k:
        img = img.filter(ImageFilter.GaussianBlur(rng.uniform(0.4, 2.6) * k))
    # noise
    if rng.random() < 0.5:
        px = img.load()
        for _ in range(int(W * H * rng.uniform(0.002, 0.02))):
            x, y = rng.randrange(W), rng.randrange(H)
            v = rng.randint(-28, 28)
            r, g, b = px[x, y]
            px[x, y] = (max(0, min(255, r + v)), max(0, min(255, g + v)), max(0, min(255, b + v)))
    # exposure
    if rng.random() < 0.5:
        f = rng.uniform(0.62, 1.18)
        img = img.point(lambda v: max(0, min(255, int(v * f))))
    return img


# ---- digit cells: the training set for the learned classifier ------------------------------------------------------
#
# One glyph per image, its cell box in the labels file. What makes these worth training on is the *light*: the family's
# photographs are of a backlit LCD, so the glass is one flat saturated colour, the lit segments are that colour much
# darker (the segment blocks the backlight), the glow round them bleeds into the glass, and the whole panel is unevenly
# lit. A classifier trained on black digits on white paper learns nothing that survives that.

# Colour casts seen in the family's own photographs: a red backlight, an orange one, an amber one, and the reflective
# grey-green of a monitor. Values are the *glass* colour; the ink is that colour scaled down by a random factor.
CASTS = {
    "red": (231, 1, 2),
    "orange": (240, 110, 10),
    "amber": (238, 140, 30),
    "lcd": (188, 198, 182),
    "lcd_dim": (150, 160, 150),
}

# Letters a seven-segment display can draw, used as "not a digit" samples. "S" is deliberately absent: it is segment
# for segment the same shape as a 5, so calling it "not a digit" would teach the classifier to doubt real fives.
SEG_LETTERS = {
    "L": "def", "o": "cdeg", "E": "adefg", "H": "bcefg", "A": "abcefg", "P": "abefg",
    "d": "bcdeg", "C": "adef", "F": "aefg", "U": "bcdef", "n": "ceg", "r": "eg", "b": "cdefg", "t": "defg",
}


def _glyph_polys(segs, x, y, w, h, t, shear):
    """The hexagons of one glyph, sheared about its own baseline (an LCD's italic lean)."""
    out = []
    for name in segs:
        poly = seg_polygon(name, 0, 0, w, h, t)
        out.append([(x + px + shear * (h - py), y + py) for px, py in poly])
    return out


def render_digit_cell(rng, cls, contrast=None):
    """One labelled glyph cell. `cls` is "0".."9" for a digit, or a distractor kind (see DISTRACTORS)."""
    ch = rng.randint(44, 70)                                  # glyph height in pixels
    pitch = ch * rng.uniform(1.02, 1.45)                      # cell width the reader will use
    wg = ch * rng.uniform(0.34, 0.58)                         # glyph width
    t = ch * rng.uniform(0.09, 0.18)                          # stroke thickness
    shear = rng.uniform(-0.26, 0.26)                          # italic lean, about the baseline
    cast = rng.choice(list(CASTS))
    glass = CASTS[cast]
    jitter = lambda c: tuple(max(0, min(255, int(v + rng.uniform(-10, 10)))) for v in c)
    glass = jitter(glass)
    # The lit segment is the glass colour scaled down: it blocks the backlight, so what is left is a fraction of it.
    k = rng.uniform(0.12, 0.85) if contrast is None else contrast
    ink = tuple(max(0, min(255, int(v * k + rng.uniform(-8, 8)))) for v in glass)
    ghost = tuple(int(g * 0.92 + i * 0.08) for g, i in zip(glass, ink))   # unlit segments are faintly visible
    show_ghost = rng.random() < 0.30

    W = int(pitch * 2.3)
    H = int(ch * 1.95)
    img = Image.new("RGB", (W, H), glass)
    d = ImageDraw.Draw(img)

    # The cell box the reader will be given: 0.62 of the pitch wide, centred on the glyph.
    box_w = 0.62 * pitch
    gx = W / 2 - wg / 2
    gy = H / 2 - ch / 2
    cx, cy = W / 2, H / 2
    box = [cx - box_w / 2, cy - ch * rng.uniform(0.46, 0.56), cx + box_w / 2, cy + ch * rng.uniform(0.46, 0.56)]

    def glyph(segs, x, y, w, h, t, ink_c, ghost_c):
        if show_ghost:
            for name in "abcdefg":
                for poly in _glyph_polys([name], x, y, w, h, t, shear):
                    d.polygon(poly, fill=ghost_c)
        for poly in _glyph_polys(segs, x, y, w, h, t, shear):
            d.polygon(poly, fill=ink_c)

    if cls in SEGMENTS:
        glyph(SEGMENTS[cls], gx, gy, wg, ch, t, ink, ghost)
        if rng.random() < 0.5:                                # neighbouring digits: they change the blur inside the cell
            side = rng.choice([-1, 1])
            nb = rng.choice(list(SEGMENTS))
            glyph(SEGMENTS[nb], gx + side * pitch, gy + rng.uniform(-0.04, 0.04) * ch, wg * rng.uniform(0.9, 1.1), ch,
                  t, ink, ghost)
    elif cls == "blank":
        pass
    elif cls == "letter":
        glyph(SEG_LETTERS[rng.choice(list(SEG_LETTERS))], gx, gy, wg, ch, t, ink, ghost)
    elif cls == "partial":
        # A failing LCD: a digit with a bar or two out. The set of bars left must not be a *different* digit's set,
        # or the sample would be a perfectly good digit labelled "not a digit" - dropping the middle bar of an 8
        # leaves exactly a 0, and teaching that would make the classifier doubt every zero.
        digit_sets = {frozenset(v) for v in SEGMENTS.values()} | {frozenset(v) for v in SEG_LETTERS.values()}
        for _ in range(20):
            segs = set(SEGMENTS[rng.choice(list(SEGMENTS))])
            for _ in range(rng.randint(2, 3)):
                if segs:
                    segs.discard(rng.choice(sorted(segs)))
            if segs and frozenset(segs) not in digit_sets:
                break
        glyph(sorted(segs), gx, gy, wg, ch, t, ink, ghost)
    elif cls == "double":                                     # the cell is a half-pitch off: two half glyphs in it
        off = pitch * rng.uniform(0.35, 0.65)
        glyph(SEGMENTS[rng.choice(list(SEGMENTS))], gx - off, gy, wg, ch, t, ink, ghost)
        glyph(SEGMENTS[rng.choice(list(SEGMENTS))], gx + off, gy, wg, ch, t, ink, ghost)
    elif cls == "blob":                                       # a reflection or a shadow over part of the cell
        glyph(SEGMENTS[rng.choice(list(SEGMENTS))], gx, gy, wg, ch, t, ink, ghost)
        bx, by = rng.uniform(0, W), rng.uniform(0, H)
        r = rng.uniform(0.18, 0.5) * ch
        shade = 255 if rng.random() < 0.5 else 0
        dd = ImageDraw.Draw(img)
        dd.ellipse([bx - r, by - r, bx + r, by + r], fill=(shade, shade, shade))
    elif cls == "edge":                                       # half the cell is off the glass
        glyph(SEGMENTS[rng.choice(list(SEGMENTS))], gx, gy, wg, ch, t, ink, ghost)
        dd = ImageDraw.Draw(img)
        side = rng.choice(["l", "r", "t", "b"])
        f = rng.uniform(0.15, 0.4)
        body = tuple(int(v * rng.uniform(0.05, 0.2)) for v in glass)
        if side == "l": dd.rectangle([0, 0, f * W, H], fill=body)
        if side == "r": dd.rectangle([W - f * W, 0, W, H], fill=body)
        if side == "t": dd.rectangle([0, 0, W, f * H], fill=body)
        if side == "b": dd.rectangle([0, H - f * H, W, H], fill=body)
    else:
        raise KeyError(cls)

    # Bloom: the backlight leaks round the lit glass, and the panel is not lit evenly.
    bright = img.convert("L").filter(ImageFilter.GaussianBlur(max(1.0, 0.10 * ch)))
    if rng.random() < 0.85:
        w = rng.uniform(0.25, 0.85)
        img = Image.blend(img, Image.merge("RGB", (bright, bright, bright)), w * 0.35)
    if rng.random() < 0.8:                                    # an uneven backlight: one side brighter than the other
        ramp = Image.linear_gradient("L").rotate(rng.uniform(0, 360), resample=Image.BILINEAR)
        ramp = ramp.resize((W, H))
        k2 = rng.uniform(0.06, 0.22)
        img = Image.composite(img.point(lambda v: min(255, int(v * (1 + k2)))), img, ramp.point(lambda v: 255 if v > 128 else 0))
    if rng.random() < 0.5:                                    # the glow of the digits themselves
        lit = img.convert("L").point(lambda v: 255 if v < 90 else 0).filter(ImageFilter.GaussianBlur(0.18 * ch))
        img = Image.composite(Image.new("RGB", (W, H), glass), img, lit.point(lambda v: int(v * rng.uniform(0.1, 0.35))))
    if rng.random() < 0.35:                                   # glare off the glass
        g = Image.new("L", (W, H), 0)
        gd = ImageDraw.Draw(g)
        rx, ry = rng.uniform(0.1, 0.5) * W, rng.uniform(0.1, 0.5) * H
        gcx, gcy = rng.uniform(0, W), rng.uniform(0, H)
        gd.ellipse([gcx - rx, gcy - ry, gcx + rx, gcy + ry], fill=rng.randint(60, 170))
        g = g.filter(ImageFilter.GaussianBlur(0.12 * ch))
        img = Image.composite(Image.new("RGB", (W, H), (255, 255, 250)), img, g)
    # focus, hand shake, sensor noise, exposure, JPEG - the same order a camera applies them
    if rng.random() < 0.75:
        img = img.filter(ImageFilter.GaussianBlur(rng.uniform(0.0, 0.055) * ch))
    px = img.load()
    if rng.random() < 0.7:
        for _ in range(int(W * H * rng.uniform(0.0005, 0.01))):
            x, y = rng.randrange(W), rng.randrange(H)
            v = rng.randint(-14, 14)
            r, g, b = px[x, y]
            px[x, y] = (max(0, min(255, r + v)), max(0, min(255, g + v)), max(0, min(255, b + v)))
    if rng.random() < 0.5:
        f = rng.uniform(0.55, 1.25)
        img = img.point(lambda v: max(0, min(255, int(v * f))))
    if rng.random() < 0.6:                                    # the phone holds the camera a little crooked
        img = img.rotate(rng.uniform(-4, 4), resample=Image.BICUBIC, fillcolor=glass)
    return img, box


DISTRACTORS = ["blank", "letter", "partial", "double", "blob", "edge"]

# Pairs that differ by one bar: the shapes a classifier mixes up. Taken from the seven-segment alphabet itself rather
# than from a confusion table, so the list is a fact about the font, not a guess about a model.
CONFUSABLE = [("0", "8"), ("5", "6"), ("6", "8"), ("3", "9"), ("0", "9"), ("2", "8"), ("1", "7"), ("3", "8")]


def digit_cells(out: Path, count: int, seed: int, pair_share: float = 0.20) -> int:
    """Write `count` labelled glyph cells: every digit, plus the things that are not a digit."""
    rng = random.Random(seed)
    labels = {}
    per_digit = max(1, int(count * 0.62 / 10))
    n_unsure = max(6, count - per_digit * 10)
    jobs = []
    for d in range(10):
        jobs += [(str(d), per_digit)]
    # A fifth of the budget goes to the cases that are actually confusable: each pair that differs by one bar, drawn at
    # the faint end and the strong end of the contrast range on purpose. A classifier trained on the easy middle of the
    # distribution is confident and wrong at the edges, and the edges are what a dim backlit LCD looks like.
    hard = max(0, int(count * pair_share))
    for a, b in CONFUSABLE:
        for digit in (a, b):
            jobs.append((digit, max(1, hard // (2 * len(CONFUSABLE))), 0.16))
            jobs.append((digit, max(1, hard // (2 * len(CONFUSABLE))), 0.72))
    # Not an even split: a cell holding half of each of two digits is the one mistake that produces a *shorter*
    # number, and a shorter number is a confident wrong reading rather than an abstention. A cell that is half off the
    # glass is the same kind of trouble at the edge of a display.
    WEIGHT = {"blank": 2, "letter": 1, "partial": 1, "double": 3, "blob": 1, "edge": 2}
    total_w = sum(WEIGHT[k] for k in DISTRACTORS)
    for kind in DISTRACTORS:
        jobs.append((kind, max(1, round(n_unsure * WEIGHT[kind] / total_w))))
    i = 0
    for job in jobs:
        cls, n = job[0], job[1]
        contrast = job[2] if len(job) > 2 else None
        for _ in range(n):
            img, box = render_digit_cell(rng, cls, contrast)
            name = f"cell_{i:05d}"
            i += 1
            quality = rng.choice([58, 70, 82, 90])
            buf = io.BytesIO()
            img.save(buf, format="JPEG", quality=quality)
            buf.seek(0)
            seen = Image.open(buf).convert("L")             # what the phone's canvas would hand the reader
            with open(out / f"{name}.pgm", "wb") as f:
                f.write(f"P5\n{seen.size[0]} {seen.size[1]}\n255\n".encode("ascii"))
                f.write(seen.tobytes())
            labels[name] = {"cls": cls, "cell": [round(v, 1) for v in box], "w": seen.size[0], "h": seen.size[1],
                            "jpeg_quality": quality}
    (out / "labels.json").write_text(json.dumps(labels, indent=0), encoding="utf8")
    print(f"{len(labels)} labelled cells -> {out}")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("out", nargs="?", default=None)
    ap.add_argument("--count", type=int, default=None)
    ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--severity", default="normal", choices=["mild", "normal", "heavy"])
    ap.add_argument("--digit-cells", action="store_true", help="one labelled glyph per image, for the classifier")
    ap.add_argument("--pair-share", type=float, default=0.20,
                    help="digit-cell mode: share of the budget spent on one-bar-different pairs at both ends of the "
                         "contrast range (0 turns it off, which is how its effect is measured)")
    a = ap.parse_args(argv)
    if a.out is None:
        ap.error("an output directory is required")
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    if a.digit_cells:
        return digit_cells(out, a.count or 6000, a.seed, a.pair_share)
    count = a.count if a.count is not None else 60
    rng = random.Random(a.seed)
    labels = {}
    for i in range(count):
        kind = "bp" if i % 2 == 0 else "gl"
        img, truth = (render_bp(rng) if kind == "bp" else render_glucose(rng))
        img = photograph(img, rng, a.severity)
        if rng.random() < 0.12:                       # a sideways meter, the way it is actually held sometimes
            img = img.rotate(90, expand=True)
        name = f"syn_{kind}_{i:03d}"
        img.save(out / f"{name}.jpg", quality=rng.choice([62, 74, 86, 92]))
        labels[name] = truth
    (out / "labels.json").write_text(json.dumps(labels, indent=1), encoding="utf8")
    print(f"{len(labels)} simulated photos -> {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
