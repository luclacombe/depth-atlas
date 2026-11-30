"""Apply the chosen avatar look (moire round-4 'sunset') to every photo's signals.
Usage: uv run winner.py signals/* -> out/winner/<stem>.png and out/winner/sheet.png"""
import sys
from pathlib import Path

from PIL import Image

from effects import OUT, sheet, to8
from moire4 import sunset
from round2 import S

od = OUT / "winner"
od.mkdir(parents=True, exist_ok=True)
tiles = []
for a in sys.argv[1:]:
    d = Path(a)
    s = S(d)
    im = to8(sunset(s))
    Image.fromarray(im).save(od / f"{d.name}.png")
    tiles += [(f"{d.name[:12]} photo", to8(s.img)), (f"{d.name[:12]} sunset", im)]
    print("done", d.name, flush=True)
sheet(tiles, cols=4, tile=440, path=od / "sheet.png", bg=(13, 17, 23))
