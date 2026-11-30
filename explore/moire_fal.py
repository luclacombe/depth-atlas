"""Compare moire looks across signal variants built from fal maps (fal_signals.py).
Rows = variants, cols = effects. Usage: uv run moire_fal.py lab1 [...] -> out/moire_fal/<stem>.png (+ tiles)"""
import sys
from pathlib import Path

from PIL import Image

import moire4
from effects import OUT, sheet, to8
from round2 import S
from round3 import _moire_fields

VARIANTS = ["current", "da_patinaN", "da_marigold2N", "da_patinaH", "iris_patinaN", "patinaHdepth_patinaN"]


def with_kd(fx, kd):
    """Same effect with stronger relief detail (cleaner normals may tolerate more than the old 0.12)."""
    def run(s):
        old = moire4.field
        moire4.field = lambda s_: (lambda m, sub, bg: (m, bg + m * sub))(*_moire_fields(s_, kd=kd))
        try:
            return fx(s)
        finally:
            moire4.field = old
    return run


FX = {"gh_mono": moire4.gh_mono, "gh_mono_kd.3": with_kd(moire4.gh_mono, 0.3), "fringes": moire4.fringes,
      "fringes_kd.3": with_kd(moire4.fringes, 0.3), "butter_brick": moire4.butter_brick, "engraved": moire4.engraved}

if __name__ == "__main__":
  for stem in sys.argv[1:]:
      tiles = []
      for v in VARIANTS:
          s = S(Path("signals_fal") / f"{stem}__{v}")
          od = OUT / "moire_fal" / stem / v
          od.mkdir(parents=True, exist_ok=True)
          for k, fx in FX.items():
              im = to8(fx(s))
              Image.fromarray(im).save(od / f"{k}.png")
              tiles.append((f"{v} | {k}", im))
      sheet(tiles, cols=len(FX), tile=380, path=OUT / "moire_fal" / f"{stem}.png", bg=(13, 17, 23))
      print("sheet", stem, flush=True)
