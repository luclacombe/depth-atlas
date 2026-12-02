"""Shading family twins (docs/spec/looks.md 3.3, unit L1): clay, studio, chrome, foil, scan, engraved, xray, glow.

Same layout as looks_depth.py. App param names, defaults and presets as in app/src/effects/families/shading.ts;
the recipes are the lab's (explore/round2.py clay_*, sunset_hd) with the light as az / el and the bump param.
"""
from __future__ import annotations

import numpy as np

from . import looks_common as C
from .render import hx

N = 1024


def _n(f, p):
    return C.bumped(f.normal, p["bump"])


def _light(p):
    return C.light(p["az"], p["el"])


def clay(f, p, outputs):
    """onBg(tint * (ambient + (1 - ambient) * shade), bg) (lab `clay_hd`)."""
    a = np.float32(p["ambient"])
    shade = C.shade(_n(f, p), _light(p))
    return C.on_bg(hx(p["tint"]) * (a + (1 - a) * shade)[..., None], p["bg"], f.mask)


def studio(f, p, outputs):
    """key * shade(Lkey) + fill * shade(Lfill) + rimColour * rimGain * rim(2.5) (lab `clay_studio`)."""
    n = _n(f, p)
    fill_dir = np.array([0.7, 0.1, 0.7], np.float32)
    fill_dir /= np.linalg.norm(fill_dir)
    c = (hx(p["key"]) * C.shade(n, _light(p))[..., None] + hx(p["fill"]) * C.shade(n, fill_dir)[..., None]
         + hx(p["rimColour"]) * np.float32(p["rimGain"]) * C.rim(n, 2.5)[..., None])
    return C.on_bg(c, p["bg"], f.mask)


# families/shading.gl.ts CHROME_SKIES (the same stops; test_looks_shading.py checks the two tables match)
CHROME_SKIES = {
    "sunset": dict(
        sky=[(0, "#ffaa5a"), (0.15, "#f55a46"), (0.45, "#781e64"), (1, "#140a32")],
        ground=[(0, "#965046"), (0.4, "#3c2332"), (1, "#19121e")]),
    "ice": dict(
        sky=[(0, "#e6f4ff"), (0.2, "#7cc4ff"), (0.5, "#2a4a8c"), (1, "#0a1024")],
        ground=[(0, "#5a6470"), (0.4, "#1c222c"), (1, "#0a0c10")]),
}


def _ramp(t, stops):
    """looks_common.ramp over explicit stops (a palette outside PALETTES)."""
    pos = np.array([q for q, _ in stops], np.float32)
    cols = np.array([hx(c) for _, c in stops], np.float32)
    t = np.clip(t, 0, 1)
    return np.stack([np.interp(t, pos, cols[:, i]) for i in range(3)], -1).astype(np.float32)


def chrome(f, p, outputs):
    """The view ray mirrored off the normal into a procedural sky (lab `clay_chrome`)."""
    n = _n(f, p)
    r = np.float32(2) * n[..., 2:3] * n - np.array([0, 0, 1], np.float32)
    t = -r[..., 1]
    env_of = CHROME_SKIES[p["sky"]]
    env = np.where((t > 0)[..., None], _ramp(t, env_of["sky"]), _ramp(-t, env_of["ground"]))
    env = env + np.exp(-np.abs(t) * np.float32(60))[..., None] * hx(p["horizon"])
    glare_dir = np.array([-0.5, -0.7, 0.5], np.float32)
    glare_dir /= np.linalg.norm(glare_dir)
    env = env + np.float32(p["glare"]) * np.clip((r * glare_dir).sum(-1), 0, 1)[..., None] ** np.float32(80)
    return C.on_bg(env.astype(np.float32), p["bg"], f.mask)


def foil(f, p, outputs):
    """Thin-film hue from the surface angle and the depth rank (lab `clay_foil`)."""
    n = _n(f, p)
    a = n[..., 0] * np.float32(0.6) + n[..., 1] * np.float32(0.4) + (1 - n[..., 2]) * np.float32(1.8) \
        + f.eq * np.float32(0.5)
    v = np.clip(np.float32(0.35) + np.float32(0.75) * C.shade(n, _light(p)), 0, 1)
    h = a * np.float32(p["hueScale"])
    rgb = C.hsv2rgb(h - np.floor(h), np.float32(p["saturation"]), v)
    return C.on_bg(rgb, p["bg"], f.mask)


def scan_phase(f, p):
    """The stripe phase x / lambda + ds * K in periods (float32, as the shader)."""
    return np.arange(N, dtype=np.float32)[None, :] / np.float32(p["lambda"]) + f.ds * np.float32(p["K"])


def scan(f, p, outputs):
    """Structured light: stripes from an off-axis projector, bent by ds (lab `clay_scan`).

    [sin(2 pi x) > 0] is 0 < fract(x) < 0.5, the shader's halfOn (float32 phases up to ~270 periods). Where the
    phase is exactly an integer (ds = 0 and x a multiple of lambda) the lab's float32 sin returns the sign of a
    rounding error; a stripe starts there and the pixel is off, which a GPU can reproduce."""
    n = _n(f, p)
    x = scan_phase(f, p)
    fr = x - np.floor(x)
    stripe = ((fr > 0) & (fr < 0.5)).astype(np.float32)
    lit = (np.float32(0.25) + np.float32(0.75) * C.shade(n, _light(p))) * stripe
    c = lit[..., None] * hx(p["colour"]) + C.rim(n, 3)[..., None] * np.float32(p["rimLevel"])
    return C.on_bg(c, p["bg"], f.mask)


def engraved(f, p, outputs):
    """A lit surface with contour lines of the depth rank cut into it (lab `clay_engraved`)."""
    n = _n(f, p)
    base = hx(p["tint"]) * (np.float32(0.2) + np.float32(0.8) * C.shade(n, _light(p)))[..., None]
    line = C.contour(f.eq * np.float32(p["n"]), 1.0)[..., None]
    out = base * (1 - np.float32(p["lineDepth"]) * line) + line * hx(p["lineInk"])
    return C.on_bg(out, p["bg"], f.mask)


def xray(f, p, outputs):
    """The rim glows, the light only fills a little (lab `clay_xray`)."""
    n = _n(f, p)
    e = np.float32(0.9) * C.rim(n, p["power"]) + np.float32(p["fill"]) * C.shade(n, _light(p))
    return C.on_bg(e[..., None] * hx(p["colour"]) * np.float32(p["gain"]), p["bg"], f.mask)


def glow(f, p, outputs):
    """ramp(eq) * (base + lightGain * shade) (lab `sunset_hd`); no bump."""
    shade = C.shade(f.normal, _light(p))
    return C.on_bg(C.ramp(f.eq, p["palette"]) * (np.float32(p["base"]) + np.float32(p["lightGain"]) * shade)[..., None],
                   p["bg"], f.mask)


LIGHT = dict(az=-144, el=33)
LOOKS = {
    "clay": C.Look(clay, dict(**LIGHT, tint="#f5ebdb", ambient=0.12, bump=1.0, bg="#000000"),
                   {"default": {}, "terracotta": dict(tint="#e0875f", bg="#0d1117", az=-120)}),
    "studio": C.Look(studio, dict(key="#ff9e52", fill="#731f6b", rimColour="#33d9ff", az=-153, el=27, rimGain=1.3,
                                  bump=1.0, bg="#080610"),
                     {"default": {}, "cool": dict(key="#9ecbff", fill="#3b1f73", rimColour="#f778ba")}),
    "chrome": C.Look(chrome, dict(sky="sunset", glare=1.5, horizon="#ffe6b3", bump=1.0, bg="#0a0814"),
                     {"default": {}, "ice": dict(sky="ice", horizon="#ffffff", bg="#05070c")}),
    "foil": C.Look(foil, dict(hueScale=1.3, saturation=0.55, **LIGHT, bump=1.0, bg="#0c0c12"),
                   {"default": {}, "pastel": dict(saturation=0.3, hueScale=0.8)}),
    "scan": C.Look(scan, dict(**{"lambda": 9.0}, K=30.0, colour="#8cd9ff", rimLevel=0.15, **LIGHT, bump=1.0,
                              bg="#04060c"),
                   {"default": {}, "fine": {"lambda": 5.0, "K": 45.0, "colour": "#e6edf3"}}),
    "engraved": C.Look(engraved, dict(n=45, lineDepth=0.75, tint="#f7e6c7", lineInk="#57380f", **LIGHT, bump=1.0,
                                      bg="#14100e"),
                       {"default": {}, "etching": dict(tint="#e6edf3", lineInk="#000000", lineDepth=0.9,
                                                       bg="#0d1117")}),
    "xray": C.Look(xray, dict(colour="#66ffe6", power=1.4, fill=0.12, gain=1.2, **LIGHT, bump=1.0, bg="#02060a"),
                   {"default": {}, "amber": dict(colour="#ffb347")}),
    "glow": C.Look(glow, dict(palette="sunset", lightGain=0.4, base=0.7, **LIGHT, bg="#0e0c22"),
                   {"default": {}, "accent": dict(palette="accent", bg="#0d1117")}),
}

# fixture -> [(stem, look, preset, overrides[, subject])]: each look's default on a (no select or boolean switches
# a code path here: chrome's sky and glow's palette only change uniforms); on b the chrome ice preset, so the ice
# ramps run through the shader once; on c clay in object and scene mode (looks.md 5 point 3)
GOLDENS = {
    "a": [(f"{look}__default", look, "default", {}) for look in LOOKS],
    "b": [("chrome__ice", "chrome", "ice", {})],
    "c": [("clay__object", "clay", "default", {}, "object"), ("clay__scene", "clay", "default", {}, "scene")],
}


def render(look, preset, overrides, f, outputs):
    return C.render(LOOKS, look, preset, overrides, f, outputs)
