"""User picks from the bands exploration (butter_brick, coral_navy, sunset_cycle), on GitHub dark.

(a) = original band colours, GitHub canvas background
(b) = dark band replaced by the GitHub canvas colour, so it melts into the page (cut-out look)
Usage: uv run gh_bands.py signals/<stem> [...]   -> out/gh_bands/<stem>/*.png and out/gh_bands/sheet.png
"""
import sys
from pathlib import Path

from PIL import Image

from bands_variants import make
from effects import OUT, sheet, to8
from round2 import S

CANVAS, MUTED = "#0d1117", "#7d8590"
PICKS = {
    "butter_brick_a": make(60, ["#f6d77a", "#b5452f"], CANVAS, MUTED, 0.45),
    "butter_brick_b": make(60, ["#f6d77a", "#b5452f", CANVAS], CANVAS, MUTED, 0.45),
    "coral_navy_a": make(60, ["#ff6f59", "#14122a"], CANVAS, MUTED, 0.45),
    "coral_navy_b": make(60, ["#ff6f59", CANVAS], CANVAS, MUTED, 0.45),
    "sunset_cycle_a": make(64, ["#1b1440", "#c2366e", "#ff8a3d", "#ffe6c2"], CANVAS, MUTED, 0.45),
    "sunset_cycle_b": make(64, [CANVAS, "#c2366e", "#ff8a3d", "#ffe6c2"], CANVAS, MUTED, 0.45),
}

if __name__ == "__main__":
    tiles = []
    for a in sys.argv[1:]:
        d = Path(a)
        s = S(d)
        od = OUT / "gh_bands" / d.name
        od.mkdir(parents=True, exist_ok=True)
        for name, fx in PICKS.items():
            rgb8 = to8(fx(s))
            Image.fromarray(rgb8).save(od / f"{name}.png")
            tiles.append((f"{d.name[:8]} {name}", rgb8))
    sheet(tiles, cols=6, tile=420, path=OUT / "gh_bands" / "sheet.png", bg=(13, 17, 23))
    print("sheet done", flush=True)
