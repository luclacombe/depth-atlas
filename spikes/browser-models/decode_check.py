"""How different is Chrome's decode + crop from a Pillow decode + crop of the same JPEG, and does it matter?

The browser's 1024 crop (out/<image>/crop1024.rgb) comes from createImageBitmap (Chrome's JPEG decoder,
colour management to sRGB, its 'high' resize). M1 fixtures made in Python would use Pillow. Here: Pillow
decode (EXIF transpose, no colour conversion), long side <= 2048 (LANCZOS), top-centred square, 1024
(LANCZOS); compare pixels, then run DA-V2 / MODNet fp32 on both crops and compare depth r / IoU.

usage: uv run --project ../../explore python decode_check.py
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

from scipy.ndimage import gaussian_filter

from ref import iou, pearson, run

HERE = Path(__file__).resolve().parent
PORTRAITS = HERE.parents[1] / "tools/portraits"


def pillow_crop(path: Path) -> np.ndarray:
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    k = min(1, 2048 / max(im.size))
    im = im.resize((round(im.width * k), round(im.height * k)), Image.Resampling.LANCZOS)
    side = min(im.size)
    x0 = (im.width - side) // 2
    return np.asarray(im.crop((x0, 0, x0 + side, side)).resize((1024, 1024), Image.Resampling.LANCZOS))


def main() -> None:
    for d in sorted(p for p in (HERE / "out").iterdir() if (p / "crop1024.rgb").exists()):
        src = PORTRAITS / f"{d.name}.jpg"
        icc = Image.open(src).info.get("icc_profile")
        b = np.fromfile(d / "crop1024.rgb", np.uint8).reshape(1024, 1024, 3)
        p = pillow_crop(src)
        diff = np.abs(b.astype(int) - p.astype(int))
        _, _, db, _ = run("depth", "fp32", b, 518)
        _, _, dp, _ = run("depth", "fp32", p, 518)
        _, _, mb, _ = run("mask", "fp32", b, 512)
        _, _, mp, _ = run("mask", "fp32", p, 512)
        fg = mb >= 0.5
        e = dp - db
        local = np.sqrt(np.mean((e - gaussian_filter(e, 4))[fg] ** 2)) / np.sqrt(np.mean((db - gaussian_filter(db, 4))[fg] ** 2))
        print(f"{d.name:22} ICC {'yes' if icc else 'no '}  pixel mean|diff| {diff.mean():.2f}  p99 {np.percentile(diff, 99):.0f}  "
              f"mean shift {(b.astype(float) - p).mean(axis=(0, 1)).round(2)}  depth r {pearson(db, dp):.5f} fg {pearson(db, dp, fg):.5f}  mask IoU {iou(mb, mp):.4f}  local error {local:.1%}")


if __name__ == "__main__":
    main()
