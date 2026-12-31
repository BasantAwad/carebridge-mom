"""Generate the app icons (PNG; iOS needs a PNG apple-touch-icon). Own artwork, MIT like the repo.
Design: full-bleed green square (OS applies its own rounding), white heart with a green plus inside,
all kept inside the central 60% so the 'maskable' safe zone is respected.
Usage: python tools/make_icons.py [outdir]   (default web/icons). Icons are committed; CI no longer needs to run this.
"""
import math
import sys
from pathlib import Path

from PIL import Image, ImageDraw

GREEN, WHITE = "#095c34", "#ffffff"  # same as the default accent; contrast 8.4:1


def heart_points(cx, cy, r, n=120):
    pts = []
    for i in range(n):
        t = 2 * math.pi * i / n
        x = 16 * math.sin(t) ** 3
        y = 13 * math.cos(t) - 5 * math.cos(2 * t) - 2 * math.cos(3 * t) - math.cos(4 * t)
        pts.append((cx + x * r / 17, cy - y * r / 17))
    return pts


def render(size, ss=4):
    s = size * ss
    img = Image.new("RGB", (s, s), GREEN)
    d = ImageDraw.Draw(img)
    r = s * 0.30  # heart half-width => ~60% of canvas, inside the maskable safe zone
    d.polygon(heart_points(s / 2, s * 0.50, r), fill=WHITE)
    a, w = s * 0.095, s * 0.05  # plus arm length / half thickness
    cx, cy = s / 2, s * 0.49
    d.rectangle([cx - w, cy - a, cx + w, cy + a], fill=GREEN)
    d.rectangle([cx - a, cy - w, cx + a, cy + w], fill=GREEN)
    return img.resize((size, size), Image.LANCZOS)


if __name__ == "__main__":
    out = Path(sys.argv[1] if len(sys.argv) > 1 else "web/icons")
    out.mkdir(parents=True, exist_ok=True)
    for size in (180, 192, 512):
        render(size).save(out / f"icon-{size}.png", optimize=True)
    print("icons written to", out)
