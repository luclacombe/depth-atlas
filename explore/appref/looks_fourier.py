"""Fourier family twins (docs/spec/looks.md 3.6, unit L3): fourier-rgb, fourier-swap, fourier-band.

The looks read the field group `fourier` (uF0, uF1: appref/fourier.py, the reference of render/fields/fourier.ts)
and add only the colouring, which is what the shader does.
"""
from __future__ import annotations

import numpy as np

from . import looks_common as C
from .fourier import fourier

_cache: list = []  # [(fields, (f0, f1))]: the 1024 px FFTs take seconds and every look of a contact sheet shares them


def group(f):
    """uF0 and uF1 of these fields, kept for the last fields asked for (the Fields object itself is the key)."""
    if not _cache or _cache[0][0] is not f:
        _cache[:] = [(f, fourier(f.lum, f.eq, f.normal[..., 0]))]
    return _cache[0][1]


def fourier_rgb(f, p, outputs):
    """(phase of lum, of eq, of n_x)^gamma, as the channels `order` names (lab `fourier_rgb`)."""
    f0, _ = group(f)
    c = f0[..., :3] ** np.float32(p["gamma"])
    return c[..., ["rgb".index(k) for k in p["order"]]]


def fourier_swap(f, p, outputs):
    """ramp(swap^gamma): amplitude of the photo, phase of the depth (lab `fourier_swap`)."""
    f0, _ = group(f)
    return C.ramp(f0[..., 3] ** np.float32(p["gamma"]), p["palette"])


def fourier_band(f, p, outputs):
    """clamp(band) * ramp(0.2 + 0.8 eq) * gain (lab `fourier_bandpass`); above 1 where the ramp times gain is."""
    _, f1 = group(f)
    r = f1[..., ("low", "mid", "high").index(p["band"])]
    return np.clip(r, 0, 1)[..., None] * C.ramp(np.float32(0.2) + np.float32(0.8) * f.eq, p["palette"]) \
        * np.float32(p["gain"])


LOOKS = {
    "fourier-rgb": C.Look(fourier_rgb, dict(gamma=0.55, order="rgb"), {"default": {}, "gbr": dict(order="gbr")}),
    "fourier-swap": C.Look(fourier_swap, dict(palette="sunset", gamma=1.0),
                           {"default": {}, "accent": dict(palette="accent")}),
    "fourier-band": C.Look(fourier_band, dict(band="mid", palette="sunset", gain=1.2),
                           {"default": {}, "fine": dict(band="high")}),
}

# fixture -> [(stem, look, preset, overrides[, subject])]: each look's default on a (fourier-rgb is one path for all
# orders), one look on b
GOLDENS = {
    "a": [(f"{look}__default", look, "default", {}) for look in LOOKS],
    "b": [("fourier-rgb__default", "fourier-rgb", "default", {})],
}


def render(look, preset, overrides, f, outputs):
    return C.render(LOOKS, look, preset, overrides, f, outputs)
