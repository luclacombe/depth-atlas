"""Run the finalist looks (bands + moire) on signal folders made from 3D renders.
Usage: uv run view_fx.py signals_3d/<a> [...]  -> out/views/<a>/*.png and out/views/sheet.png"""
import sys
from pathlib import Path

from PIL import Image

import moire4
from effects import OUT, sheet, to8
from bands_variants import make
from gh_bands import CANVAS, MUTED, PICKS
from round2 import S

FX = {"butter_brick_b": PICKS["butter_brick_b"],
      "butter_brick_b36": make(36, ["#f6d77a", "#b5452f", CANVAS], CANVAS, MUTED, 0.45), "sunset_cycle_b": PICKS["sunset_cycle_b"],
      "moire_gh_mono": moire4.gh_mono, "moire_butter": moire4.butter_brick, "moire_fringes": moire4.fringes}
tiles = []
for a in sys.argv[1:]:
    d = Path(a)
    s = S(d)
    od = OUT / "views" / d.name
    od.mkdir(parents=True, exist_ok=True)
    tiles.append((f"{d.name} render", to8(s.img)))
    for k, fx in FX.items():
        im = to8(fx(s))
        Image.fromarray(im).save(od / f"{k}.png")
        tiles.append((f"{d.name[-5:]} {k}", im))
name = sys.argv[1].split("/")[-1].rsplit("_", 1)[0]
sheet(tiles, cols=len(FX) + 1, tile=360, path=OUT / "views" / f"sheet_{name}.png", bg=(13, 17, 23))
print("sheet done")
