"""Face crops at full resolution: detail strength (kd) sweep on the cleaner fal normals.
Usage: uv run moire_fal_zoom.py lab1 [...] -> out/moire_fal/<stem>_zoom.png"""
import sys
from pathlib import Path

import numpy as np

import moire4
from effects import OUT, sheet, to8
from moire_fal import with_kd
from round2 import S

ROWS = [("current", 0.12), ("current", 0.5), ("da_patinaN", 0.5), ("da_patinaN", 1.0), ("da_marigold2N", 0.5),
        ("da_marigold2N", 1.0), ("iris_patinaN", 0.5), ("patinaHdepth_patinaN", 0.12)]
for stem in sys.argv[1:]:
    tiles = []
    for v, kd in ROWS:
        s = S(Path("signals_fal") / f"{stem}__{v}")
        ys, xs = np.nonzero(s.mask > 0.5)
        cy, cx = int(np.percentile(ys, 30)), int(np.median(xs))  # upper part of the subject = face
        y0, x0 = np.clip(cy - 300, 0, 1024 - 600), np.clip(cx - 300, 0, 1024 - 600)
        for k in ("gh_mono", "fringes", "gh_accent"):
            im = to8(with_kd(getattr(moire4, k), kd)(s))[y0:y0 + 600, x0:x0 + 600]
            tiles.append((f"{v} kd{kd} | {k}", im))
    sheet(tiles, cols=6, tile=400, path=OUT / "moire_fal" / f"{stem}_zoom.png", bg=(13, 17, 23))
    print("zoom", stem, flush=True)
