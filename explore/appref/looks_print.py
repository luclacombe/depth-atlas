"""Print family twins (docs/spec/looks.md 3.4): dither, ink, ink-topo (unit L2). Pattern as looks_depth.py: a Look per
look, GOLDENS and render for tools/export_fixtures.py, which writes golden/index-print.json.
"""
from __future__ import annotations

import numpy as np

from . import looks_common as C


def dither(f, p, outputs):
    """Block mean of the tone over cell x cell, quantised with the Bayer matrix indexed by block (lab `dither` after
    `bayer_hd` / `clay_dither`; cv2 INTER_AREA at an integer factor is the block mean, INTER_NEAREST the repeat)."""
    if p["source"] == "depth":
        m = np.float32(p["lumMix"])
        t = ((np.float32(1) - m) * f.eq + m * f.lumN) * f.mask
    else:
        a = np.float32(p["ambient"])
        t = (a + (np.float32(1) - a) * C.shade(f.normal, C.light(p["az"], p["el"]))) * f.mask
    t = t.astype(np.float32)
    cell, size = int(p["cell"]), t.shape[0]
    blocks = size // cell
    # rows, then columns, in the order of the shader's loop: the sums round alike
    total = np.zeros((blocks, blocks), np.float32)
    for dy in range(cell):
        for dx in range(cell):
            total += t[dy::cell, dx::cell]
    avg = total / np.float32(cell * cell)
    bayer = np.tile(C.bayer8(), (blocks // 8 + 1, blocks // 8 + 1))[:blocks, :blocks]
    steps = np.float32(p["levels"] - 1)
    q = np.floor(avg * steps + bayer) / steps
    return C.ramp(np.repeat(np.repeat(q, cell, 0), cell, 1), p["palette"])


def ink(f, p, outputs):
    """mix(ink, paper, 1 - e), e = clamp(edges w) (1 - d + d eq) clamp(mask + o) (M4 `new_ink`)."""
    f32 = np.float32
    d = f32(p["depth"])
    e = (np.clip(outputs["edges"] * f32(p["weight"]), 0, 1) * ((1 - d) + d * f.eq)
         * np.clip(f.mask + f32(p["outside"]), 0, 1))
    ink_, paper = C.hx(p["ink"]), C.hx(p["paper"])
    return ink_ + (paper - ink_) * (1 - e)[..., None]


def ink_topo(f, p, outputs):
    """ramp(max(k contour(eq n, w) mask, clamp(edges w))) (M4 `new_ink_topo`)."""
    f32 = np.float32
    c = C.contour(f.eq * f32(p["n"]), p["width"]) * f32(p["contour"]) * f.mask
    e = np.clip(outputs["edges"] * f32(p["weight"]), 0, 1)
    return C.ramp(np.maximum(c, e), p["palette"])


LOOKS = {
    "dither": C.Look(dither, dict(palette="bayer", levels=3, cell="2", source="depth", lumMix=0.25, ambient=0.08,
                                  az=-144, el=33),
                     {"default": {}, "clay": dict(source="light", levels=2, palette="ember"),
                      "gameboy": dict(levels=4, palette="gameboy", cell="4")}),
    "ink": C.Look(ink, dict(weight=1.6, depth=0.65, ink="#14121e", paper="#f4ecdc", outside=0.25),
                  {"default": {}, "night": dict(ink="#f4ecdc", paper="#14121e")}),
    "ink-topo": C.Look(ink_topo, dict(n=40, weight=1.4, palette="ink-topo", contour=0.55, width=0.9),
                       {"default": {}, "mono": dict(palette="mono")}),
}

# fixture -> [(stem, look, preset, overrides[, subject])]: each look's default on a, plus dither's light source
# (preset clay) and its cell sizes 1 (override) and 4 (preset gameboy); ink-topo on b; ink in object mode on c
GOLDENS = {
    "a": [
        ("dither__default", "dither", "default", {}),
        ("dither__clay", "dither", "clay", {}),
        ("dither__cell1", "dither", "default", {"cell": "1"}),
        ("dither__gameboy", "dither", "gameboy", {}),
        ("ink__default", "ink", "default", {}),
        ("ink-topo__default", "ink-topo", "default", {}),
    ],
    "b": [("ink-topo__default", "ink-topo", "default", {})],
    "c": [("ink__object", "ink", "default", {}, "object")],
}


def render(look, preset, overrides, f, outputs):
    return C.render(LOOKS, look, preset, overrides, f, outputs)
