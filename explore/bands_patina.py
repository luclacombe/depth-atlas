"""Bands with fal PATINA detail: the band field gets relief detail from PATINA normals added to equalised depth,
so band edges bend around eyes, nose, mouth and folds. Form shading also uses PATINA normals.

V(s, n) = eq * n + kd * detail + 0.5   (detail = high-passed integrated normals, unit std inside the subject)
Usage: uv run bands_patina.py lab1 [...] -> out/bands_patina/<stem>/*.png, <stem>.png (full) and <stem>_zoom.png
"""
import sys
from contextlib import contextmanager
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

import bands_variants
from bands_variants import make
from effects import OUT, sheet, to8
from gh_bands import CANVAS, MUTED
from round2 import S
from round3 import relief_detail
import topo_variants

LOOKS = {
    "butter_brick_b": lambda form: make(60, ["#f6d77a", "#b5452f", CANVAS], CANVAS, MUTED, 0.45, form),
    "coral_navy_b": lambda form: make(60, ["#ff6f59", CANVAS], CANVAS, MUTED, 0.45, form),
    "sunset_cycle_b": lambda form: make(64, [CANVAS, "#c2366e", "#ff8a3d", "#ffe6c2"], CANVAS, MUTED, 0.45, form),
}
# (label, signal variant, kd, form)
ROWS = [("finalist (DA + Marigold v1)", "current", 0.0, 0.12),
        ("patina kd0.3", "da_patinaN", 0.3, 0.12),
        ("patina kd0.6", "da_patinaN", 0.6, 0.12),
        ("patina kd1.0", "da_patinaN", 1.0, 0.12),
        ("patina kd0.6 form.3", "da_patinaN", 0.6, 0.3)]


@contextmanager
def detail(kd):
    """Temporarily swap the band field for one with relief detail added."""
    old = bands_variants.V
    cache = {}

    def V(s, n=60):
        if id(s) not in cache:
            cache[id(s)] = np.clip(gaussian_filter(relief_detail(s), 1.2), -2.5, 2.5)
        return s.eq * n + kd * cache[id(s)] + 0.5

    bands_variants.V = V
    try:
        yield
    finally:
        bands_variants.V = old


def crop_face(s, im, size=560):
    ys, xs = np.nonzero(s.mask > 0.5)
    cy, cx = int(np.percentile(ys, 30)), int(np.median(xs))
    y0, x0 = np.clip(cy - size // 2, 0, 1024 - size), np.clip(cx - size // 2, 0, 1024 - size)
    return im[y0:y0 + size, x0:x0 + size]


for stem in sys.argv[1:]:
    full, zoom = [], []
    od = OUT / "bands_patina" / stem
    od.mkdir(parents=True, exist_ok=True)
    for label, var, kd, form in ROWS:
        topo_variants._bg_cache.clear()  # keyed by id(s); ids get reused across S objects
        s = S(Path("signals_fal") / f"{stem}__{var}")
        with detail(kd):
            for look, mk in LOOKS.items():
                im = to8(mk(form)(s))
                tag = f"{look}__{var}_kd{kd}_form{form}"
                Image.fromarray(im).save(od / f"{tag}.png")
                full.append((f"{label} | {look}", im))
                zoom.append((f"{label} | {look}", crop_face(s, im)))
    sheet(full, cols=len(LOOKS), tile=420, path=OUT / "bands_patina" / f"{stem}.png", bg=(13, 17, 23))
    sheet(zoom, cols=len(LOOKS), tile=420, path=OUT / "bands_patina" / f"{stem}_zoom.png", bg=(13, 17, 23))
    print("sheets", stem, flush=True)
