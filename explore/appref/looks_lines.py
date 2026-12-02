"""Lines family twins (docs/spec/looks.md 3.2) after v0: terrain (unit L2). v0's moire, bands and topo live in
appref/render.py. Pattern as looks_depth.py: a Look per look, GOLDENS and render for tools/export_fixtures.py,
which writes golden/index-lines.json.
"""
from __future__ import annotations

import numpy as np

from . import looks_common as C


def terrain(f, p, outputs):
    """onBg(ramp(floor(eq n) / n) * (0.4 + 0.8 shade) * (1 - c contour(eq n, w)), bg) (lab `terrain_hd`)."""
    n = np.float32(p["n"])
    v = f.eq * n
    tint = C.ramp(np.floor(v) / n, p["palette"])
    shade = C.shade(f.normal, C.light(p["az"], p["el"]))
    out = tint * (np.float32(0.4) + np.float32(0.8) * shade)[..., None]
    out = out * (1 - np.float32(p["contour"]) * C.contour(v, p["width"]))[..., None]
    return C.on_bg(out, p["bg"], f.mask)


LOOKS = {
    "terrain": C.Look(terrain, dict(n=24, contour=0.55, palette="terrain", width=0.9, az=-144, el=33, bg="#ede6d1"),
                      {"default": {}, "night": dict(palette="sunset", bg="#0d1117", contour=0.7)}),
}

# fixture -> [(stem, look, preset, overrides[, subject])]: each look's default on a
GOLDENS = {
    "a": [("terrain__default", "terrain", "default", {})],
}


def render(look, preset, overrides, f, outputs):
    return C.render(LOOKS, look, preset, overrides, f, outputs)
