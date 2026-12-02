"""CLAHE looks (docs/spec/looks.md 3.7, unit L5): moire-engraved and topo-engraving, the two looks that read the
`tone` field group. Pattern as looks_depth.py: a Look per look, GOLDENS and render for tools/export_fixtures.py, which
writes golden/index-clahe.json. The `fringes` style of v0's moire needs no group and lives in appref/render.py, with
its golden among v0's.
"""
from __future__ import annotations

import numpy as np

from . import looks_common as C
from . import render as R
from .fourier import tone

# How the fields are upsampled to the 2 x 2 sub-samples: bilinear, as the shader. The lab regression sets "cubic".
INTERP = "linear"


def moire_engraved(f, p, outputs):
    """Line thickness from the photo. D = clamp(lineMin + lineGain (1 - toneSoft)); per sub-sample
    P = [fract(Y / lam) < D] AND [fract(Y / lam + X / lam * tilt + F) < D]; out = comp(bg, ink, P * dim).
    F and D are composed at texel resolution and then interpolated (the clamp and m15 * eq are not linear)."""
    f32 = np.float32
    _, soft = tone(f.lum)
    up = R.upsampler(f.size, INTERP)
    F = up(R.moire_phase(f, p))
    D = up(np.clip(f32(p["lineMin"]) + f32(p["lineGain"]) * (1 - soft), 0, 1)).astype(np.float64)
    X, Y = (a.astype(np.float64) for a in R.subgrid(f.size))
    lam = p["lambda"]
    g1 = np.mod(Y, lam) < D * lam  # on the remainder, as the shader: sub-rows exactly on a period stay exact
    g2 = np.mod(Y / lam + X / lam * p["tilt"] + F, 1.0) < D
    cov = R.down((g1 & g2).astype(f32))
    dim = p["bgDim"] + (1 - p["bgDim"]) * f.m15
    return R.comp(C.hx(p["bg"]), C.hx(p["ink"]), cov * dim)


def topo_engraving(f, p, outputs):
    """Contour weight from the photo's darkness: lines(eq n + 0.5, width) with
    width = widthMin + widthGain (invertTone ? tone : 1 - tone), over v0 topo's scene lines (lab `engraving`)."""
    f32 = np.float32
    t, _ = tone(f.lum)
    width = f32(p["widthMin"]) + f32(p["widthGain"]) * (t if p["invertTone"] else 1 - t)
    L = R.lines(f.eq * f32(p["n"]) + f32(0.5), width, 0, 0.0, 1.0)
    bg = C.hx(p["bg"])
    sub = R.comp(bg, C.hx(p["ink"]), L)
    back = R.comp(bg, C.hx(p["bgInk"]), R.scene_lines(f), p["bgAlpha"])
    return R.finish(sub, back, f)


LOOKS = {
    "moire-engraved": C.Look(
        moire_engraved,
        {"lambda": 5.0, "lineGain": 0.45, "ink": "#e6edf3", "lineMin": 0.25, "Ks": 11.0, "kd": 0.12, "Kb": 6.0,
         "tilt": 0.015, "bgDim": 0.35, "bg": "#0d1117"},
        {"default": {}, "paper": dict(ink="#2a1d2e", bg="#f1e8d6", bgDim=0.5)}),
    "topo-engraving": C.Look(
        topo_engraving,
        dict(n=75, widthGain=2.6, ink="#2a1d2e", widthMin=0.5, invertTone=False, bg="#f1e8d6", bgInk="#8f8270",
             bgAlpha=0.5),
        {"default": {}, "dark": dict(invertTone=True, ink="#e6edf3", bg="#0d1117", bgInk="#7d8590")}),
}

# fixture -> [(stem, look, preset, overrides[, subject])]: each look's default and topo-engraving's invertTone on a,
# one look on b, the object-mode run on c
GOLDENS = {
    "a": [
        ("moire-engraved__default", "moire-engraved", "default", {}),
        ("topo-engraving__default", "topo-engraving", "default", {}),
        ("topo-engraving__dark", "topo-engraving", "dark", {}),
    ],
    "b": [("topo-engraving__default", "topo-engraving", "default", {})],
}


def render(look, preset, overrides, f, outputs):
    return C.render(LOOKS, look, preset, overrides, f, outputs)
