"""Depth family twins (docs/spec/looks.md 3.1) after v0: normals (unit L0). v0's depth lives in appref/render.py.

The pattern for looks_<family>.py: a Look per look (app param names, defaults and presets as in
app/src/effects/families/<family>.ts), GOLDENS and render for tools/export_fixtures.py, which writes
golden/index-depth.json.
"""
from __future__ import annotations

import numpy as np

from . import looks_common as C
from .fourier import relief as relief_field


def normals(f, p, outputs):
    """onBg(n' * 0.5 + 0.5, bg), n' = n scaled by bump (lab `normal_map`)."""
    n = C.bumped(f.normal, p["bump"])
    return C.on_bg(n * 0.5 + 0.5, p["bg"], f.mask)


def relief(f, p, outputs):
    """onBg(ramp(R), bg), R = the relief field, 1 - R inverted (lab `raw_relief` with its grey ramp)."""
    r = relief_field(f.ds, f.eq, f.mask)
    return C.on_bg(C.ramp(np.float32(1) - r if p["invert"] else r, p["palette"]), p["bg"], f.mask)


LOOKS = {
    "normals": C.Look(normals, dict(bump=1.0, bg="#000000"),
                      {"default": {}, "soft": dict(bump=0.5, bg="#0d1117")}),
    "relief": C.Look(relief, dict(palette="grey", invert=False, bg="#000000"),
                     {"default": {}, "sunset": dict(palette="sunset", bg="#0e0c22")}),
}

# fixture -> [(stem, look, preset, overrides[, subject])]: each look's default on a, one look per family on b
GOLDENS = {
    "a": [("normals__default", "normals", "default", {}), ("relief__default", "relief", "default", {}),
          ("relief__invert", "relief", "default", {"invert": True})],
    "b": [("normals__default", "normals", "default", {})],
}


def render(look, preset, overrides, f, outputs):
    return C.render(LOOKS, look, preset, overrides, f, outputs)
