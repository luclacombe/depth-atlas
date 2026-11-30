"""Side exploration: thinner topo bands in different colours.

Bands = alternating fills between depth contours. Rendered at 2x and area-downsampled so thin bands stay smooth.
Usage: uv run bands_variants.py signals/<stem> [...]   -> out/bands/<stem>/*.png and out/bands/<stem>_bands.png
"""
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from effects import N, OUT, ramp, sheet, shade, to8
from round2 import S
from topo_variants import GH, V, comp, finish, hx, lines, scene_lines

K = 2  # supersampling factor


def up(a):
    a = a.astype(np.float32)
    if a.ndim == 2:
        return cv2.resize(a, (N * K, N * K), interpolation=cv2.INTER_CUBIC)
    return np.dstack([cv2.resize(a[..., i], (N * K, N * K), interpolation=cv2.INTER_CUBIC) for i in range(a.shape[2])])


def down(a):
    return cv2.resize(a.astype(np.float32), (N, N), interpolation=cv2.INTER_AREA)


def bands(s, n, colours, form=0.12):
    """Cycle through `colours` (list of RGB 0..1 arrays, or HxWx3 fields) band by band."""
    v2 = up(V(s, n))
    idx = (np.floor(v2) % len(colours)).astype(int)
    out = np.zeros((N * K, N * K, 3), np.float32)
    for i, c in enumerate(colours):
        c = up(c) if np.ndim(c) == 3 else c
        out = np.where((idx == i)[..., None], c, out)
    out = down(out)
    if form:
        out *= (1 - form) + form * shade(s.n)[..., None]  # keep a hint of the face's form
    return out


def bg_lines(s, bg, ink, a=0.55):
    return comp(bg, ink, scene_lines(s), a)


def make(n, cols, bg, bg_ink, a=0.55, form=0.12):
    return lambda s: finish(bands(s, n, [hx(c) if isinstance(c, str) else c for c in cols], form), bg_lines(s, hx(bg), hx(bg_ink), a), s)


# ---------------- two-colour, thin ----------------
sage_thin = make(60, ["#a9b89a", "#efe6d2"], "#2f3a2a", "#7d8a6c", 0.7)
coral_navy = make(60, ["#ff6f59", "#14122a"], "#14122a", "#4a4570", 0.6)
mint_plum = make(60, ["#9be3c4", "#3b1f4a"], "#2a1535", "#6b4a7d", 0.6)
butter_brick = make(60, ["#f6d77a", "#b5452f"], "#3a1712", "#8a4a3a", 0.6)
ice_ink = make(70, ["#dfe9f3", "#1b2a3a"], "#121c27", "#4f6377", 0.6)
op_art = make(100, ["#f4f1ea", "#111111"], "#111111", "#555555", 0.5, form=0.0)


# ---------------- GitHub dark ----------------
def gh_bands_mono(s):
    """GitHub dark: light/dark text-colour bands on the face, muted background lines."""
    sub = bands(s, 60, [GH["fg"], GH["subtle"]], 0.15)
    return finish(sub, bg_lines(s, GH["canvas"], GH["muted"], 0.45), s)


def gh_bands_accent(s):
    """GitHub dark: canvas bands alternating with accent bands graded blue -> purple -> pink by depth."""
    acc = ramp(s.eq, [(0, tuple(GH["blue"] * 255)), (0.55, tuple(GH["purple"] * 255)), (1, tuple(GH["pink"] * 255))])
    sub = bands(s, 60, [acc, GH["canvas"]], 0.1)
    return finish(sub, bg_lines(s, GH["canvas"], GH["muted"], 0.45), s)


# ---------------- multi-colour cycles ----------------
sunset_cycle = make(64, ["#1b1440", "#c2366e", "#ff8a3d", "#ffe6c2"], "#120d2c", "#4a3a6a", 0.6)
ocean_cycle = make(60, ["#0d3b47", "#3fb3b0", "#f1e3c2"], "#082a33", "#2f6a72", 0.6)
spectral = make(72, ["#e45b5b", "#f0a04b", "#e9d66b", "#6cc08b", "#4f8fd6", "#8a63c9"], "#14121c", "#4a4560", 0.55)


# ---------------- signal-coloured ----------------
def dino_bands(s):
    """DINO colour bands alternating with near-black."""
    sub = bands(s, 56, [np.clip(s.dino_rgb() * 1.1, 0, 1), hx("#0e0c14")], 0.1)
    return finish(sub, bg_lines(s, GH["canvas"], GH["muted"], 0.45), s)


def photo_bands(s):
    """The photo's own colours in every other band, cream in between."""
    sub = bands(s, 60, [np.clip(s.img * 1.05, 0, 1), hx("#f1e8d6")], 0.0)
    return finish(sub, bg_lines(s, hx("#f1e8d6"), hx("#8f8270"), 0.5), s)


def neon_fill(s):
    """Sunset ramp by depth in every other band, dark in between."""
    col = ramp(s.eq, [(0, (150, 110, 255)), (0.35, (255, 90, 140)), (0.7, (255, 170, 80)), (1, (255, 245, 215))])
    sub = bands(s, 60, [col, hx("#16142e")], 0.1)
    return finish(sub, bg_lines(s, hx("#16142e"), hx("#4a3a7a"), 0.6), s)


def bg_banded(s):
    """Background banded too (by its own equalised depth), in low-contrast tones; subject in high contrast."""
    sub = bands(s, 60, [hx("#ff6f59"), hx("#14122a")], 0.12)
    from scipy.ndimage import gaussian_filter

    bgm = s.mask < 0.5
    d = gaussian_filter(s.depth, 1.2)
    srt = np.sort(d[bgm]) if bgm.any() else np.sort(d.ravel())
    v2 = up(np.searchsorted(srt, d) / len(srt) * 40)
    back = down(np.where((np.floor(v2) % 2 == 0)[..., None], hx("#1f1c3a"), hx("#14122a")))
    return finish(sub, back, s)


EFFECTS = [gh_bands_mono, gh_bands_accent, sage_thin, coral_navy, mint_plum, butter_brick, ice_ink, op_art,
           sunset_cycle, ocean_cycle, spectral, dino_bands, photo_bands, neon_fill, bg_banded]
NAMES = ["gh_bands_mono", "gh_bands_accent", "sage_thin", "coral_navy", "mint_plum", "butter_brick", "ice_ink",
         "op_art", "sunset_cycle", "ocean_cycle", "spectral", "dino_bands", "photo_bands", "neon_fill", "bg_banded"]


def run(d: Path):
    s = S(d)
    od = OUT / "bands" / d.name
    od.mkdir(parents=True, exist_ok=True)
    tiles = [("photo", to8(s.img))]
    for name, fx in zip(NAMES, EFFECTS):
        rgb8 = to8(fx(s))
        Image.fromarray(rgb8).save(od / f"{name}.png")
        tiles.append((name, rgb8))
    sheet(tiles, cols=6, tile=420, path=OUT / "bands" / f"{d.name}_bands.png", bg=(13, 17, 23))
    print("sheet:", d.name, flush=True)


if __name__ == "__main__":
    for a in sys.argv[1:]:
        run(Path(a))
