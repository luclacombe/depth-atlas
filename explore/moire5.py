"""Moire round 5: all round-4 looks, with relief detail from fal PATINA normals at kd 0.5 (was Marigold v1 at 0.12).
Usage: uv run moire5.py lab1 [...] -> out/moire5/<stem>/*.png and out/moire5/<stem>_moire5.png"""
import sys
from pathlib import Path

from PIL import Image

import moire4
from effects import OUT, sheet, to8
from moire_fal import with_kd
from round2 import S

KD = 0.5
for stem in sys.argv[1:]:
    s = S(Path("signals_fal") / f"{stem}__da_patinaN")
    od = OUT / "moire5" / stem
    od.mkdir(parents=True, exist_ok=True)
    tiles = [("photo", to8(s.img))]
    for fx in moire4.EFFECTS:
        im = to8(with_kd(fx, KD)(s))
        Image.fromarray(im).save(od / f"{fx.__name__}.png")
        tiles.append((fx.__name__, im))
    sheet(tiles, cols=5, tile=420, path=OUT / "moire5" / f"{stem}_moire5.png", bg=(13, 17, 23))
    print("sheet", stem, flush=True)
