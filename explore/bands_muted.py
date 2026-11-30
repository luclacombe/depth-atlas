"""Muted butter_brick_b variants: softer, less saturated band colours, and a background that uses the subject's
own colour scheme (warm dark ground, brick/butter line work, or faint background bands) instead of GitHub grey.
Original signals only (Depth Anything V2 + Marigold v1), no PATINA.

Usage: uv run bands_muted.py signals/lab1 [...] -> out/bands_muted/<stem>/*.png and out/bands_muted/<stem>.png
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from bands_variants import bands, down, up
from effects import OUT, sheet, to8
from round2 import S
from topo_variants import comp, finish, hx, scene_lines

CANVAS = "#0d1117"


def bg_bands(s, c1, c2, n=40):
    """Faint bands in the background too, from background-equalised scene depth (echoes the subject)."""
    bgm = s.mask < 0.5
    d = gaussian_filter(s.depth, 1.2)
    srt = np.sort(d[bgm]) if bgm.any() else np.sort(d.ravel())
    v2 = up(np.searchsorted(srt, d) / len(srt) * n)
    return down(np.where((np.floor(v2) % 2 == 0)[..., None], hx(c1), hx(c2)))


def two_tone_lines(s, ground, ink_a, ink_b, a=0.5):
    """Background line work in both subject colours: brick at the top, butter towards the bottom."""
    t = np.linspace(0, 1, s.mask.shape[0], dtype=np.float32)[:, None, None]
    ink = hx(ink_a) * (1 - t) + hx(ink_b) * t
    return comp(hx(ground), ink, scene_lines(s), a)


def variant(cols, back, form=0.12):
    return lambda s: finish(bands(s, 60, [hx(c) for c in cols], form), back(s), s)


V = {
    # bands on GitHub canvas, bg lines in muted brick
    "a_canvas_brick_lines": variant(["#d6be88", "#9a4e3c", CANVAS],
                                    lambda s: comp(hx(CANVAS), hx("#8f5240"), scene_lines(s), 0.8)),
    # warm near-black ground shared by the dark band and the background, brick lines
    "b_warm_ground": variant(["#d6be88", "#9a4e3c", "#1a1412"],
                             lambda s: comp(hx("#1a1412"), hx("#9a5a46"), scene_lines(s), 0.8)),
    # more muted, butter-toned lines
    "c_softer_butter_lines": variant(["#c9b385", "#8a4a3b", "#17120f"],
                                     lambda s: comp(hx("#17120f"), hx("#a8916a"), scene_lines(s), 0.65)),
    # lines graded brick -> butter down the frame
    "d_two_tone_lines": variant(["#d2ba86", "#94503f", "#18130f"],
                                lambda s: two_tone_lines(s, "#18130f", "#94503f", "#b39c70", 0.75)),
    # background banded faintly in the subject's dark tones + brick lines
    "e_bg_bands": variant(["#d2ba86", "#94503f", "#18130f"],
                          lambda s: comp(bg_bands(s, "#18130f", "#2c1d17"), hx("#8f5240"), scene_lines(s), 0.5)),
    # dusty: lowest saturation, brick-tinted ground
    "f_dusty": variant(["#bfae8c", "#7d4a3f", "#1d1614"],
                       lambda s: comp(hx("#1d1614"), hx("#8a5e4f"), scene_lines(s), 0.8), form=0.18),
    # background = the subject's own three bands (by background depth), darkened to ~30%: an echo of the subject
    "g_bg_echo": variant(["#d2ba86", "#94503f", "#18130f"],
                         lambda s: bg_bands3(s, ["#3f382a", "#33201a", "#18130f"])),
}


def bg_bands3(s, cols, n=40):
    bgm = s.mask < 0.5
    d = gaussian_filter(s.depth, 1.2)
    srt = np.sort(d[bgm]) if bgm.any() else np.sort(d.ravel())
    idx = np.floor(up(np.searchsorted(srt, d) / len(srt) * n)) % len(cols)
    out = np.zeros(idx.shape + (3,), np.float32)
    for i, c in enumerate(cols):
        out[idx == i] = hx(c)
    return down(out)


if __name__ == "__main__":
    for a in sys.argv[1:]:
        d = Path(a)
        s = S(d)
        od = OUT / "bands_muted" / d.name
        od.mkdir(parents=True, exist_ok=True)
        tiles = [("finalist butter_brick_b", np.asarray(Image.open(OUT.parent.parent / "finalists" / f"01_bands_butter_brick_b_{d.name}.png").convert("RGB")))] \
            if (OUT.parent.parent / "finalists" / f"01_bands_butter_brick_b_{d.name}.png").exists() else []
        for name, fx in V.items():
            im = to8(fx(s))
            Image.fromarray(im).save(od / f"{name}.png")
            tiles.append((name, im))
        sheet(tiles, cols=4, tile=480, path=OUT / "bands_muted" / f"{d.name}.png", bg=(13, 17, 23))
        print("sheet", d.name, flush=True)
