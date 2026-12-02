"""Features family twins (docs/spec/looks.md 3.5, unit L4): the six DINO looks, all reading the `dino` field group
(appref/dino.py), whose textures the shaders get as uD0 (g0, g1, g2, blur(g0, 2)), uD1 (r0, r1, r2, blur(eq * mask, 1))
and uBlocks (b3, b4, b5, block mask).

Every look applies recolour(., hue, saturation) to the feature colour. The module follows the contract of
looks_depth.py: LOOKS, GOLDENS and render for tools/export_fixtures.py.
"""
from __future__ import annotations

import numpy as np

from . import looks_common as C
from .dino import BLOCKS, dino_group
from .render import hx

_groups: dict[int, tuple] = {}


def group(f, outputs):
    """The dino group of a fixture's fields, computed once per Fields object (about a second each)."""
    if id(f) not in _groups:
        _groups[id(f)] = (f, dino_group(f.lum, f.eq, f.mask, outputs["features"]))  # holds f, so its id stays unique
    return _groups[id(f)][1]


def dino(f, p, outputs):
    """onBg(recolour(g), bg)."""
    g = group(f, outputs)["uD0"][..., :3]
    return C.on_bg(C.recolour(g, p["hue"], p["saturation"]), p["bg"], f.mask)


def dino_patches(f, p, outputs):
    """One flat tile per DINO patch: tile X = floor(X G / N), coloured by the unguided r at the tile's centre pixel
    floor((tile + 0.5) N / G), where the bicubic upscale passes through the patch value. No lab counterpart."""
    g = outputs["features"].shape[0]  # the patch grid (37); the shader holds it as a constant, tested
    n = f.size
    centre = (2 * (np.arange(n) * g // n) + 1) * n // (2 * g)
    r = group(f, outputs)["uD1"][..., :3][centre][:, centre]
    return C.on_bg(C.recolour(r, p["hue"], p["saturation"]), p["bg"], f.mask)


def dino_blocks(f, p, outputs):
    """Components 3 to 5 on a 48 x 48 grid (cv2 INTER_NEAREST up: block floor(X * 48 / N)), shown where the block
    mask is above 0.5."""
    b = group(f, outputs)["uBlocks"]
    idx = np.arange(f.size) * BLOCKS // f.size  # exact for N a multiple of 64 (1024: floor(X * 3 / 64))
    b = b[idx][:, idx]
    return np.where((b[..., 3] > 0.5)[..., None], C.recolour(b[..., :3], p["hue"], p["saturation"]), hx(p["bg"]))


def dino_clay(f, p, outputs):
    """onBg(recolour(g) * (0.2 + 0.95 shade), bg) (lab `clay_dino`)."""
    g = group(f, outputs)["uD0"][..., :3]
    lit = np.float32(0.2) + np.float32(0.95) * C.shade(C.bumped(f.normal, p["bump"]), C.light(p["az"], p["el"]))
    return C.on_bg(C.recolour(g, p["hue"], p["saturation"]) * lit[..., None], p["bg"], f.mask)


def dino_moire(f, p, outputs):
    """onBg(recolour(g) * (0.25 + 0.85 s), bg), s = 0.5 + 0.5 sin(2 pi (Y / lambda + d K)), d = blur(eq * mask, 1).

    The phase goes through fract, as in the shader: sin of an argument near 2000 rad is reduced poorly on GPUs."""
    gr = group(f, outputs)
    y = np.arange(f.size, dtype=np.float32)[:, None]
    t = y / np.float32(p["lambda"]) + gr["uD1"][..., 3] * np.float32(p["K"])
    s = np.float32(0.5) + np.float32(0.5) * np.sin(np.float32(2 * np.pi) * (t - np.floor(t)))
    lit = np.float32(0.25) + np.float32(0.85) * s
    return C.on_bg(C.recolour(gr["uD0"][..., :3], p["hue"], p["saturation"]) * lit[..., None], p["bg"], f.mask)


def dino_topo(f, p, outputs):
    """onBg(recolour(g) * (base + contour(blur(g0, 2) * n, width)), bg): contour lines of the first component."""
    gr = group(f, outputs)
    line = C.contour(gr["uD0"][..., 3] * np.float32(p["n"]), p["width"])
    lit = np.float32(p["base"]) + line
    return C.on_bg(C.recolour(gr["uD0"][..., :3], p["hue"], p["saturation"]) * lit[..., None], p["bg"], f.mask)


_COLOUR = dict(hue=0, saturation=1.0)
LOOKS = {
    "dino": C.Look(dino, dict(**_COLOUR, bg="#000000"), {"default": {}, "shifted": dict(hue=120)}),
    "dino-patches": C.Look(dino_patches, dict(**_COLOUR, bg="#000000"),
                           {"default": {}, "muted": dict(saturation=0.5, bg="#0d1117")}),
    "dino-blocks": C.Look(dino_blocks, dict(**_COLOUR, bg="#000000"), {"default": {}, "shifted": dict(hue=200)}),
    "dino-clay": C.Look(dino_clay, dict(az=-144, el=33, **_COLOUR, bump=1.0, bg="#08080c"),
                        {"default": {}, "side": dict(az=180, el=20)}),
    "dino-moire": C.Look(dino_moire, {"lambda": 5.0, "K": 10.0, **_COLOUR, "bg": "#000000"},
                         {"default": {}, "fine": {"lambda": 3.5, "K": 14.0}}),
    "dino-topo": C.Look(dino_topo, dict(n=28, **_COLOUR, width=1.2, base=0.15, bg="#06060a"),
                        {"default": {}, "dense": dict(n=48)}),
}

# fixture -> [(stem, look, preset, overrides[, subject])]: each look's default on a (no select or boolean switches a
# code path; two presets also run recolour away from the identity), dino-topo on b, dino in object mode on c
GOLDENS = {
    "a": [(f"{look}__default", look, "default", {}) for look in LOOKS]
    + [("dino__shifted", "dino", "shifted", {}), ("dino-patches__muted", "dino-patches", "muted", {})],
    "b": [("dino-topo__default", "dino-topo", "default", {})],
    "c": [("dino__object", "dino", "default", {}, "object")],
}


def render(look, preset, overrides, f, outputs):
    return C.render(LOOKS, look, preset, overrides, f, outputs)
