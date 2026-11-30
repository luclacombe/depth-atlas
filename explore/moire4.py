"""Moire round 4: colour versions on GitHub dark + new interference structures.

All use the round-3 "scene" phase field: background phase from scene depth (few broad fringes, dimmed),
subject phase from equalised depth + gentle relief detail. Patterns are supersampled 2x.
Usage: uv run moire4.py signals/<stem> [...]   -> out/moire4/<stem>/*.png and out/moire4/<stem>_moire4.png
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from effects import N, OUT, ramp, sheet, to8
from round2 import S
from round3 import _grating, _lab_merge, _moire_fields, soft_mask, supersample
from topo_variants import GH, comp, hx, lum01

CANVAS = GH["canvas"]


def field(s):
    """Combined phase field (cycles): scene depth everywhere + detailed subject depth inside the mask."""
    m, sub, bg = _moire_fields(s)
    return m, bg + m * sub


def classic(s, lam=5.0):
    m, f = field(s)
    return m, supersample(lambda X, Y, up: _grating(X, Y, up(f), lam))


def paint(s, ink, bg=CANVAS, bg_dim=0.35, lam=5.0):
    """Classic horizontal moire, ink over bg; background fringes dimmed."""
    m, v = classic(s, lam)
    return comp(bg, ink, v * (bg_dim + (1 - bg_dim) * m))


# ---------------- colour versions ----------------
def gh_mono(s):
    return paint(s, GH["fg"])


def gh_accent(s):
    ink = ramp(s.eq, [(0, tuple(GH["blue"] * 255)), (0.55, tuple(GH["purple"] * 255)), (1, tuple(GH["pink"] * 255))])
    return paint(s, ink)


def butter_brick(s):
    """Matches the band finalist: butter lines on brick inside the subject, canvas outside."""
    m, v = classic(s)
    sub = comp(hx("#b5452f"), hx("#f6d77a"), v)
    back = comp(CANVAS, hx("#7d8590"), v, 0.35)
    mm = soft_mask(s)[..., None]
    return sub * mm + back * (1 - mm)


def coral(s):
    return paint(s, hx("#ff6f59"))


def sunset(s):
    ink = ramp(s.eq, [(0, (194, 54, 110)), (0.5, (255, 138, 61)), (1, (255, 230, 194))])
    return paint(s, ink)


# ---------------- new structures ----------------
def radial(s, lam=5.0):
    """Concentric rings vs rings pushed by the phase field: circular moire for a round avatar."""
    m, f = field(s)

    def fn(X, Y, up):
        r = np.hypot(X - N / 2, Y - N / 2)
        F = up(f)
        return ((np.sin(2 * np.pi * r / lam) > 0) & (np.sin(2 * np.pi * (r / lam + F)) > 0)).astype(np.float32)

    v = supersample(fn)
    ink = ramp(s.eq, [(0, (246, 215, 122)), (1, (255, 245, 225))])
    return comp(CANVAS, ink, v * (0.35 + 0.65 * m))


def rgb(s, lam=5.0):
    """Three gratings (0/60/120 deg), one per colour channel, each bent by a different amount: additive colour."""
    m, sub, bg = _moire_fields(s)
    chans = []
    for th, k in ((0, 1.0), (np.pi / 3, 1.2), (2 * np.pi / 3, 1.4)):
        f = bg + m * sub * k
        chans.append(supersample(lambda X, Y, up: _grating(X, Y, up(f), lam, th)))
    v = np.dstack(chans) * (0.3 + 0.7 * m)[..., None]
    return np.clip(CANVAS + v * 0.95, 0, 1)


def dots(s, lam=7.0):
    """Two dot screens, one shifted by the phase field and rotated 3 deg: rosette moire, like misprinted halftone."""
    m, f = field(s)

    def fn(X, Y, up):
        F = up(f)
        d1 = ((X / lam) % 1 - 0.5) ** 2 + ((Y / lam) % 1 - 0.5) ** 2 < 0.05
        a = np.deg2rad(3)
        Xr, Yr = X * np.cos(a) - Y * np.sin(a), X * np.sin(a) + Y * np.cos(a)
        d2 = ((Xr / lam + F * 0.5) % 1 - 0.5) ** 2 + ((Yr / lam + F * 0.5) % 1 - 0.5) ** 2 < 0.05
        return (d1 | d2).astype(np.float32)  # union = two halftone screens printed on top of each other

    v = supersample(fn)
    return comp(CANVAS, hx("#f0883e"), np.clip(v * 1.3, 0, 1) * (0.3 + 0.7 * m))


def woven(s, lam=6.0):
    """Horizontal and vertical moires layered: a woven / basket look."""
    m, f = field(s)
    h = supersample(lambda X, Y, up: _grating(X, Y, up(f), lam))
    v = supersample(lambda X, Y, up: _grating(X, Y, up(f * 0.8), lam, np.pi / 2))
    out = comp(CANVAS, hx("#58a6ff"), v * 0.85)
    out = comp(out, hx("#f6d77a"), h * 0.9)
    return out * (0.35 + 0.65 * soft_mask(s))[..., None]


def engraved(s, lam=5.0):
    """Line THICKNESS from the photo (darker = thicker): facial features return through the moire."""
    m, f = field(s)
    duty = gaussian_filter(0.25 + 0.45 * (1 - lum01(s)), 1.0)

    def fn(X, Y, up):
        F, D = up(f), up(duty)
        g1 = (Y / lam) % 1 < D
        g2 = (Y / lam + X / lam * 0.015 + F) % 1 < D
        return (g1 & g2).astype(np.float32)

    v = supersample(fn)
    return comp(CANVAS, GH["fg"], v * (0.35 + 0.65 * m))


def fringes(s, lam=5.0):
    """Mostly the interference ('beat') pattern with only a hint of the carrier lines: smooth, clean fringes."""
    m, f = field(s)

    def fn(X, Y, up):
        F = up(f)
        return (0.5 + 0.5 * np.sin(2 * np.pi * Y / lam)) * (0.5 + 0.5 * np.sin(2 * np.pi * (Y / lam + X / lam * 0.015 + F)))

    p = supersample(fn)
    beat = np.clip(gaussian_filter(p, lam * 0.7) * 2.6, 0, 1)
    v = 0.75 * beat + 0.25 * p
    ink = ramp(s.eq, [(0, (181, 69, 47)), (0.6, (246, 215, 122)), (1, (255, 245, 225))])
    return comp(CANVAS, ink, v * (0.3 + 0.7 * m))


def dino(s):
    """DINO colours, lightness from the moire pattern blended with the photo's light."""
    m, v = classic(s)
    L = 0.12 + 0.75 * v * (0.55 + 0.45 * lum01(s))
    out = _lab_merge(L, s.dino_rgb(), 1.2)
    mm = soft_mask(s)[..., None]
    return out * mm + comp(CANVAS, GH["muted"], v, 0.35) * (1 - mm)


EFFECTS = [gh_mono, gh_accent, butter_brick, coral, sunset,
           radial, rgb, dots, woven, engraved, fringes, dino]


def run(d: Path):
    s = S(d)
    od = OUT / "moire4" / d.name
    od.mkdir(parents=True, exist_ok=True)
    tiles = [("photo", to8(s.img))]
    for fx in EFFECTS:
        rgb8 = to8(fx(s))
        Image.fromarray(rgb8).save(od / f"{fx.__name__}.png")
        tiles.append((fx.__name__, rgb8))
    sheet(tiles, cols=5, tile=420, path=OUT / "moire4" / f"{d.name}_moire4.png", bg=(13, 17, 23))
    print("sheet:", d.name, flush=True)


if __name__ == "__main__":
    for a in sys.argv[1:]:
        run(Path(a))
