"""Signal variants from fal 2D maps, so the moire phase field can be driven by different depth/detail sources.

For each photo, signals_fal/<stem>__<variant>/ gets image/mask/dino caches from signals/<stem> plus its own
depth_hd.npy (bigger = closer, 0..1) and normals.npy (y-down, +z to camera, same convention as Marigold v1 here).
Usage: uv run fal_signals.py lab1 lab2
"""
import shutil
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).parent
FAL = ROOT / "out" / "fal"


def unit(n):
    return n / (np.linalg.norm(n, axis=2, keepdims=True) + 1e-8)


def align(new, ref, m, label):
    """Normal-map PNGs use different axis conventions. Flip each axis so it correlates positively with the
    reference normals inside the subject (prints the correlations so a bad match is visible)."""
    out = new.copy()
    cs = []
    for i in range(3):
        c = np.corrcoef(new[..., i][m], ref[..., i][m])[0, 1]
        cs.append(round(float(c), 2))
        if c < 0:
            out[..., i] *= -1
    print(f"  {label}: axis correlations vs Marigold v1 {cs}")
    return unit(out)


def png_normals(p):
    return unit(np.asarray(Image.open(p).convert("RGB")).astype(np.float32) / 255 * 2 - 1)


def match_range(a, ref, m):
    """Affine-map a onto ref's 2..98 percentile range inside the mask (keeps the moire's phase scale)."""
    a_lo, a_hi = np.percentile(a[m], [2, 98])
    r_lo, r_hi = np.percentile(ref[m], [2, 98])
    return (a - a_lo) / (a_hi - a_lo + 1e-8) * (r_hi - r_lo) + r_lo


def height_normals(h, k=60.0):
    gy, gx = np.gradient(gaussian_filter(h, 0.7))
    return unit(np.dstack([-gx * k, -gy * k, np.ones_like(h)]))


def build(stem):
    src = ROOT / "signals" / stem
    m = np.asarray(Image.open(src / "mask.png")) > 127
    da = np.load(src / "depth_hd.npy")
    mg1 = np.load(src / "normals.npy")
    iris = -np.load(FAL / stem / "irisz" / "depth_map.npy")  # log depth, bigger = farther -> negate
    iris = np.clip((iris - np.percentile(iris, 0.5)) / (np.percentile(iris, 99.9) - np.percentile(iris, 0.5)), 0, 1)
    patN = align(png_normals(FAL / stem / "patina" / "images0.png"), mg1, m, "PATINA normal")
    mg2N = align(png_normals(FAL / stem / "marigold_n" / "image.png"), mg1, m, "Marigold V2 normal")
    H = np.asarray(Image.open(FAL / stem / "patina" / "images1.png").convert("L")).astype(np.float32) / 255
    patHN = height_normals(H)  # derived in our own convention (white = near); no flip needed
    Hd = da.copy()
    Hd[m] = match_range(H, da, m)[m]  # subject depth = PATINA height (sculpted), background stays DA
    Hd = np.where(m, Hd, da)
    Hd = gaussian_filter(Hd, 0.6)

    variants = {
        "current": (da, mg1),
        "da_patinaN": (da, patN),
        "da_marigold2N": (da, mg2N),
        "da_patinaH": (da, patHN),
        "iris_patinaN": (iris, patN),
        "patinaHdepth_patinaN": (Hd, patN),
    }
    for name, (d, n) in variants.items():
        od = ROOT / "signals_fal" / f"{stem}__{name}"
        od.mkdir(parents=True, exist_ok=True)
        for f in ("image.png", "mask.png", "dino6.npy", "dino6raw.npy"):
            if (src / f).exists():
                shutil.copy(src / f, od / f)
        np.save(od / "depth_hd.npy", d.astype(np.float32))
        np.save(od / "normals.npy", n.astype(np.float32))
    print("variants:", stem, list(variants))


if __name__ == "__main__":
    for st in sys.argv[1:]:
        build(st)
