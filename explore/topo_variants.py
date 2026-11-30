"""Side exploration: colour / style variants of topo_light. Two tuned for GitHub dark, the rest experimental.

Usage: uv run topo_variants.py signals/<stem>   -> out/topo/<stem>/*.png and out/topo/<stem>_topo.png
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from effects import N, OUT, ramp, sheet, shade, to8
from round2 import S, xx, yy
from round3 import _lab_merge, _clahe01, soft_mask

hx = lambda h: np.array([int(h[i : i + 2], 16) for i in (1, 3, 5)], np.float32) / 255

# GitHub dark (Primer) palette
GH = dict(canvas=hx("#0d1117"), subtle=hx("#161b22"), border=hx("#30363d"), fg=hx("#e6edf3"), muted=hx("#7d8590"),
          blue=hx("#58a6ff"), purple=hx("#bc8cff"), pink=hx("#f778ba"), green=hx("#3fb950"), orange=hx("#f0883e"))


# ---------------- core ----------------
def lines(v, width=1.3, major_every=5, minor=0.65, steep=0.7):
    """Anti-aliased contour lines at integer v. Width can be an array. Lines fade out where the surface is so
    steep that contours would merge into a solid blob (silhouette edges)."""
    f = np.abs(v - np.round(v))
    gy, gx = np.gradient(v)
    w = np.abs(gx) + np.abs(gy) + 1e-4
    L = np.clip(1 - f / (w * width), 0, 1)
    L *= np.clip((steep - w) / (0.5 * steep), 0, 1)
    if major_every:
        L *= np.where(np.round(v) % major_every == 0, 1.0, minor)
    return L


def comp(bg, ink, L, alpha=1.0):
    """Paint ink (colour or HxWx3) over bg with coverage L."""
    a = (np.clip(L, 0, 1) * alpha)[..., None]
    return bg * (1 - a) + ink * a


_bg_cache = {}


def scene_lines(s, n=40, n_lum=14, kd=0.15):
    """Background detail from three sources:
    1. scene depth, histogram-equalised over the BACKGROUND only (spreads its range over many contours),
    2. fine surface detail from integrated Marigold normals (they cover the whole frame),
    3. contours of photo brightness: picks up things with no depth (sky, clouds, sea)."""
    key = id(s)
    if key not in _bg_cache:
        from round3 import integrate_normals

        bgm = s.mask < 0.5
        d = gaussian_filter(s.depth, 1.2)
        srt = np.sort(d[bgm]) if bgm.any() else np.sort(d.ravel())
        eq = np.searchsorted(srt, d) / len(srt)
        Z = integrate_normals(s.n)
        det = gaussian_filter(Z - gaussian_filter(Z, 8), 1.2)
        det /= det[bgm].std() + 1e-8 if bgm.any() else det.std() + 1e-8
        vd = eq * n + np.clip(det, -3, 3) * kd + 0.5
        lum = gaussian_filter(s.lum, 2.5)
        lo, hi = np.percentile(lum[bgm] if bgm.any() else lum, [1, 99])
        vl = np.clip((lum - lo) / (hi - lo + 1e-8), 0, 1) * n_lum + 0.5
        _bg_cache[key] = np.clip(lines(vd, 1.0, 5, 0.7, steep=0.9) + 0.6 * lines(vl, 0.9, 0, steep=0.9), 0, 1)
    return _bg_cache[key]


def finish(sub, back, s, sigma=0.8):
    m = soft_mask(s, sigma)[..., None]
    return sub * m + back * (1 - m)


def lum01(s):
    return _clahe01(gaussian_filter(s.lum, 1.0))


def V(s, n=60):
    return s.eq * n + 0.5  # +0.5: flat clipped regions (eq == 0 or 1) sit between lines, not on one


# ---------------- GitHub dark (tuned) ----------------
def gh_mono(s):
    """GitHub dark: off-white majors, muted minors; background echoes in border grey."""
    v = V(s)
    Lmaj = lines(v, 1.4, 5, 0.0)
    Lmin = lines(v, 1.2, 0) - Lmaj
    sub = comp(comp(GH["canvas"], GH["muted"], Lmin), GH["fg"], Lmaj)
    back = comp(GH["canvas"], GH["muted"], scene_lines(s), 0.5)
    return finish(sub, back, s)


def gh_accent(s):
    """GitHub dark: lines graded through GitHub's accent colours (blue -> purple -> pink) by depth."""
    v = V(s)
    ink = ramp(s.eq, [(0, tuple(GH["blue"] * 255)), (0.55, tuple(GH["purple"] * 255)), (1, tuple(GH["pink"] * 255))])
    sub = comp(GH["canvas"], ink, lines(v, 1.4, 5, 0.6) * 1.05)
    back = comp(GH["canvas"], GH["muted"], scene_lines(s), 0.45)
    return finish(sub, back, s)


# ---------------- experimental ----------------
def sand(s):
    """topo_light, a step darker: warm sand paper, deep ink."""
    bg = hx("#e2d3b5")
    ink = ramp(s.eq, [(0, (50, 20, 60)), (0.5, (140, 35, 45)), (1, (190, 80, 20))])
    return finish(comp(bg, ink, lines(V(s), 1.4)), comp(bg, hx("#7d6a50"), scene_lines(s), 0.55), s)


def charcoal(s):
    """topo_light inverted: cream lines on warm charcoal."""
    bg = hx("#24201d")
    ink = ramp(s.eq, [(0, (190, 150, 130)), (1, (250, 236, 210))])
    return finish(comp(bg, ink, lines(V(s), 1.4)), comp(bg, hx("#7a6d60"), scene_lines(s), 0.6), s)


def engraving(s):
    """Line WEIGHT from the photo's darkness: features (eyes, brows, mouth) come back through thicker lines."""
    bg = hx("#f1e8d6")
    width = 0.5 + 2.6 * (1 - lum01(s))
    L = lines(V(s, 75), width, 0, steep=1.0)
    return finish(comp(bg, hx("#2a1d2e"), L), comp(bg, hx("#8f8270"), scene_lines(s), 0.5), s)


def gh_engraving(s):
    """Engraving weights on GitHub dark: an experimental third GitHub option."""
    width = 0.5 + 2.6 * lum01(s)  # brighter skin -> heavier light lines
    L = lines(V(s, 75), width, 0, steep=1.0)
    return finish(comp(GH["canvas"], GH["fg"], L * 0.95), comp(GH["canvas"], GH["muted"], scene_lines(s), 0.5), s)


def blueprint(s):
    bg = hx("#1d4e89")
    grid = ((xx % 32 < 1) | (yy % 32 < 1)).astype(np.float32)
    base = comp(bg, hx("#4f7fb8"), grid, 0.5)
    sub = comp(base, hx("#eaf3ff"), lines(V(s), 1.3, 5, 0.55))
    return finish(sub, comp(base, hx("#9cc0e8"), scene_lines(s), 0.6), s)


def riso(s):
    """Two-colour risograph: pink and blue line sets half a level apart, slightly misregistered."""
    paper = hx("#f3ecdf")
    v = V(s, 46)
    Lp = lines(v, 1.6, 0)
    Lb = np.roll(lines(v + 0.5, 1.6, 0), (3, -2), (0, 1))  # v already offset; this is the other half-level
    pink, blue = hx("#ff48b0"), hx("#0078bf")
    out = paper * (1 - Lp[..., None] * (1 - pink)) * (1 - Lb[..., None] * (1 - blue))  # multiply, like ink
    return finish(out, comp(paper, hx("#7fa6cf"), scene_lines(s), 0.5), s)


def gold(s):
    bg = hx("#0b0a09")
    ink = ramp(s.eq, [(0, (120, 80, 30)), (0.5, (205, 160, 70)), (1, (255, 230, 160))])
    L = lines(V(s), 1.3, 5, 0.6)
    L = np.clip(L + gaussian_filter(L, 1.8) * 0.35, 0, 1)
    return finish(comp(bg, ink, L), comp(bg, hx("#6b5530"), scene_lines(s), 0.6), s)


def thermal(s):
    bg = hx("#050505")
    ink = ramp(s.eq, [(0, (40, 0, 90)), (0.3, (200, 0, 80)), (0.6, (255, 120, 0)), (0.85, (255, 230, 60)), (1, (255, 255, 240))])
    return finish(comp(bg, ink, lines(V(s), 1.5, 5, 0.7)), comp(bg, hx("#5a1838"), scene_lines(s), 0.8), s)


def lime_violet(s):
    bg = hx("#2a0f4a")
    return finish(comp(bg, hx("#c6ff3d"), lines(V(s), 1.4, 5, 0.6)), comp(bg, hx("#7a55a8"), scene_lines(s), 0.6), s)


def dino_lines(s):
    """Lines coloured by DINOv2 features, on dark."""
    ink = np.clip(s.dino_rgb() * 1.15, 0, 1)
    bg = GH["canvas"]
    return finish(comp(bg, ink, lines(V(s), 1.4, 5, 0.65)), comp(bg, GH["muted"], scene_lines(s), 0.45), s)


def dino_fill_lines(s):
    """DINO colour field (soft, light) as fill, dark topo lines on top."""
    fill = _lab_merge(0.55 + 0.35 * lum01(s), s.dino_rgb(), 0.9)
    sub = comp(fill, hx("#1a1424"), lines(V(s), 1.3, 5, 0.6), 0.85)
    bg = hx("#f1e8d6")
    return finish(sub, comp(bg, hx("#8f8270"), scene_lines(s), 0.5), s)


def normal_lines(s):
    """Lines coloured by surface direction (softened normal map), on dark."""
    c = s.n * 0.5 + 0.5
    c = c * 0.7 + c.mean(2, keepdims=True) * 0.3
    bg = hx("#0f0d18")
    return finish(comp(bg, np.clip(c * 1.1, 0, 1), lines(V(s), 1.4, 5, 0.65)), comp(bg, hx("#5a5270"), scene_lines(s), 0.6), s)


def photo_lines(s):
    """The original photo's colours, visible only through the lines."""
    bg = hx("#f1e8d6")
    ink = np.clip(s.img * 0.85, 0, 1)
    return finish(comp(bg, ink, lines(V(s, 70), 1.8, 0)), comp(bg, hx("#8f8270"), scene_lines(s), 0.5), s)


def bands_duo(s):
    """Alternating two-colour bands with thin lines: sage and cream."""
    v = V(s, 30)
    band = (np.floor(v) % 2)[..., None]
    fill = hx("#a9b89a") * band + hx("#efe6d2") * (1 - band)
    fill = fill * (0.88 + 0.12 * shade(s.n))[..., None]
    sub = comp(fill, hx("#2f3a2a"), lines(v, 0.9, 0), 0.7)
    bg = hx("#2f3a2a")
    return finish(sub, comp(bg, hx("#7d8a6c"), scene_lines(s), 0.7), s)


EFFECTS = [gh_mono, gh_accent, gh_engraving, sand, charcoal, engraving, blueprint, riso,
           gold, thermal, lime_violet, dino_lines, dino_fill_lines, normal_lines, photo_lines, bands_duo]


def run(d: Path):
    s = S(d)
    od = OUT / "topo" / d.name
    od.mkdir(parents=True, exist_ok=True)
    tiles = [("photo", to8(s.img))]
    for fx in EFFECTS:
        rgb8 = to8(fx(s))
        Image.fromarray(rgb8).save(od / f"{fx.__name__}.png")
        tiles.append((fx.__name__, rgb8))
    sheet(tiles, cols=6, tile=420, path=OUT / "topo" / f"{d.name}_topo.png", bg=(13, 17, 23))
    print("sheet:", d.name, flush=True)


if __name__ == "__main__":
    for a in sys.argv[1:]:
        run(Path(a))
