"""Turn a folder of photos into the grayscale files the vision harness reads (P5 PGM), and print what it did.

The phone decodes a photo with the browser's canvas; the harness has no canvas, so this step does the one thing the
canvas would have done: read the JPEG and hand over plain luminance. Nothing else is changed - no crop, no
sharpening, no straightening - because the decoder must see what the camera saw.

Usage: python tools/vision/prep_images.py SRC_DIR OUT_DIR [--max-edge 1280]
Writes OUT_DIR/<name>.pgm and OUT_DIR/manifest.json. Requires Pillow (already used by tools/make_icons.py).
"""
import argparse
import json
import sys
from pathlib import Path

from PIL import Image, ImageOps

EXTS = {".jpg", ".jpeg", ".png", ".heic", ".webp", ".bmp"}


def prep(src: Path, out: Path, max_edge: int) -> dict:
    im = Image.open(src)
    im = ImageOps.exif_transpose(im)          # the phone writes rotation in EXIF; canvas applies it, so do we
    im = im.convert("L")
    w, h = im.size
    if max(w, h) > max_edge:
        k = max_edge / max(w, h)
        im = im.resize((max(1, round(w * k)), max(1, round(h * k))), Image.LANCZOS)
    return {"w": im.size[0], "h": im.size[1], "gray": list(im.getdata())}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("src"); ap.add_argument("out")
    ap.add_argument("--max-edge", type=int, default=1280)
    a = ap.parse_args(argv)
    src, out = Path(a.src), Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    manifest = {}
    for p in sorted(src.iterdir()):
        if p.suffix.lower() not in EXTS or p.name.startswith("."):
            continue
        rec = prep(p, out, a.max_edge)
        name = p.stem
        with open(out / f"{name}.pgm", "wb") as f:
            f.write(f"P5\n{rec['w']} {rec['h']}\n255\n".encode("ascii"))
            f.write(bytes(rec["gray"]))
        manifest[name] = {"w": rec["w"], "h": rec["h"], "source": p.name}
        print(f"{name}: {rec['w']}x{rec['h']}")
    (out / "manifest.json").write_text(json.dumps(manifest, indent=1, ensure_ascii=False), encoding="utf8")
    print(f"{len(manifest)} image(s) -> {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
