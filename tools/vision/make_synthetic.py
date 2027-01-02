"""Generate photographic simulations of meter displays, for measuring the reader before the family's own photos exist.

This is a SIMULATION, not evidence about real photographs. It exists so the decoder can be developed and regression-
tested against known values at scale, and so every failure mode (glare, blur, tilt, dim light, a sideways meter) is
covered by name. `docs/eval/README.md` says plainly which numbers come from here and which come from real photos.

Usage: python tools/vision/make_synthetic.py OUT_DIR [--count N] [--seed S]
Writes OUT_DIR/<name>.jpg plus OUT_DIR/labels.json (the ground truth, in tools/eval_ocr.py's shape).
Requires Pillow.
"""
import argparse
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


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("out"); ap.add_argument("--count", type=int, default=60); ap.add_argument("--seed", type=int, default=7)
    ap.add_argument("--severity", default="normal", choices=["mild", "normal", "heavy"])
    a = ap.parse_args(argv)
    out = Path(a.out); out.mkdir(parents=True, exist_ok=True)
    rng = random.Random(a.seed)
    labels = {}
    for i in range(a.count):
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
