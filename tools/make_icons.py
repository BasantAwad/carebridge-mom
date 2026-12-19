"""Generate placeholder PNG icons (iOS needs PNG apple-touch-icon). Run in CI before deploying Pages.
Usage: python tools/make_icons.py web/icons
Replace with real artwork later; this keeps the repo free of binary files.
"""
import sys
from pathlib import Path

from PIL import Image, ImageDraw

out = Path(sys.argv[1] if len(sys.argv) > 1 else "web/icons")
out.mkdir(parents=True, exist_ok=True)
for size in (180, 192, 512):
    img = Image.new("RGB", (size, size), "#0b3d2e")
    d = ImageDraw.Draw(img)
    m, w = size * 0.28, size * 0.16
    d.rectangle([size / 2 - w / 2, m, size / 2 + w / 2, size - m], fill="white")  # plus sign
    d.rectangle([m, size / 2 - w / 2, size - m, size / 2 + w / 2], fill="white")
    img.save(out / f"icon-{size}.png")
print("icons written to", out)
