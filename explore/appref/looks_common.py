"""Look kit (docs/spec/looks.md section 2): the Python twins of app/src/effects/palettes.ts, the GLSL helpers in
app/src/effects/shaders/lib/ and the light / hue uniforms of app/src/effects/program-kit.ts.

Every looks_<family>.py builds on it: a `Look` per look (renderer, defaults, presets in app param names), `GOLDENS`
and `render` for tools/export_fixtures.py (its docstring has the module contract), `LOOKS` for
tools/contact_sheet.py. Arrays stay float32 where the shader is float32 (looks.md 5).
"""
from __future__ import annotations

from typing import Callable, NamedTuple

import numpy as np
from matplotlib.colors import hsv_to_rgb

from .derive import Fields
from .render import hx

# palettes.ts PALETTES (looks.md 2.3); app/src/effects/palettes.test.ts checks the two tables match.
PALETTES = {
    "grey": [(0, "#000000"), (1, "#ffffff")],
    "sunset": [(0, "#140c28"), (0.35, "#6e1e5a"), (0.6, "#e65a3c"), (0.85, "#fab45a"), (1, "#fff0d2")],
    "accent": [(0, "#58a6ff"), (0.55, "#bc8cff"), (1, "#f778ba")],
    "terrain": [(0, "#28463c"), (0.3, "#78965a"), (0.55, "#dcc88c"), (0.8, "#be7850"), (1, "#faf5f0")],
    "bayer": [(0, "#0e0c22"), (0.5, "#eb5f3c"), (1, "#f8ecd6")],
    "ember": [(0, "#0e0c22"), (1, "#ff965a")],
    "gameboy": [(0, "#0f380f"), (0.33, "#306230"), (0.67, "#8bac0f"), (1, "#9bbc0f")],
    "ink-topo": [(0, "#0d1117"), (0.6, "#e65a3c"), (1, "#ffecc8")],
    "mono": [(0, "#0d1117"), (1, "#e6edf3")],
}


def ramp(t, palette: str):
    """GLSL ramp(uRamp, uRampN, t): np.interp per channel over the palette's stops, t clamped to 0..1 -> (.., 3)."""
    stops = PALETTES[palette]
    pos = np.array([p for p, _ in stops], np.float32)
    cols = np.array([hx(c) for _, c in stops], np.float32)
    t = np.clip(t, 0, 1)
    return np.stack([np.interp(t, pos, cols[:, i]) for i in range(3)], -1).astype(np.float32)


# ---------------- light (looks.md 2.2) ----------------
def light(az: float, el: float) -> np.ndarray:
    """program-kit.ts lightVector: (cos el cos az, cos el sin az, sin el), degrees; x right, y down, z to the viewer.
    Float angles are fine: the lab regression passes the lab's exact vectors as angles (light_angles)."""
    a, e = np.radians(az), np.radians(el)
    return np.array([np.cos(e) * np.cos(a), np.cos(e) * np.sin(a), np.sin(e)])


def light_angles(v) -> tuple[float, float]:
    """A lab light vector (not normalised) as (az, el) in degrees, the inverse of light()."""
    x, y, z = np.asarray(v, np.float64) / np.linalg.norm(v)
    return float(np.degrees(np.arctan2(y, x))), float(np.degrees(np.arcsin(z)))


def shade(n, L):
    """clamp(dot(n, L), 0, 1) per pixel (lab `shade`)."""
    return np.clip(n @ np.asarray(L, np.float32), 0, 1)


def rim(n, p: float):
    """clamp(1 - nz, 0, 1)^p (lab `rim`)."""
    return np.clip(1 - n[..., 2], 0, 1) ** np.float32(p)


def bumped(n, bump: float):
    """The bump param: nx, ny scaled, renormalised (as derive with k = 500 * bump)."""
    m = n * np.array([bump, bump, 1], np.float32)
    return m / np.linalg.norm(m, axis=-1, keepdims=True)


# ---------------- colour (looks.md 2.4) ----------------
def on_bg(rgb, bg: str, mask):
    """rgb * mask + bg * (1 - mask) (lab `on_bg`)."""
    m = mask[..., None]
    return rgb * m + hx(bg) * (1 - m)


def hsv2rgb(h, s, v):
    """matplotlib's hsv_to_rgb (the GLSL port's reference), h in [0, 1)."""
    return hsv_to_rgb(np.stack(np.broadcast_arrays(h, s, v), -1)).astype(np.float32)


def hue_rotation(deg: float) -> np.ndarray:
    """program-kit.ts hueRotation: first row (a, b, c) of the rotation about the grey axis (circulant)."""
    c, s = np.cos(np.radians(deg)), np.sin(np.radians(deg))
    k = (1 - c) / 3
    return np.array([c + k, k - s / np.sqrt(3), k + s / np.sqrt(3)])


def recolour(c, hue: float, sat: float):
    """GLSL recolour: rotate by hue around the grey axis, then grey * (1 - sat) + c' * sat, clamped."""
    a, b, d = hue_rotation(hue)
    R = np.array([[a, b, d], [d, a, b], [b, d, a]], np.float32)
    r = c @ R.T
    grey = r.mean(-1, keepdims=True)
    return np.clip(grey * np.float32(1 - sat) + r * np.float32(sat), 0, 1)


# ---------------- patterns (looks.md 2.4) ----------------
def contour(v, width: float):
    """Anti-aliased lines at integer v; slope from np.gradient (as the lab's contour)."""
    f = np.abs(v - np.round(v))
    gy, gx = np.gradient(v)
    w = np.abs(gx) + np.abs(gy) + np.float32(1e-4)
    return np.clip(1 - f / (w * np.float32(width)), 0, 1)


def bayer8() -> np.ndarray:
    """The lab's bayer(8): (b + 0.5) / 64, indexed [Y mod 8][X mod 8]."""
    b = np.array([[0]])
    while b.shape[0] < 8:
        b = np.block([[4 * b, 4 * b + 2], [4 * b + 3, 4 * b + 1]])
    return ((b + 0.5) / 64).astype(np.float32)


# ---------------- looks ----------------
class Look(NamedTuple):
    """One look's twin. fn(f, p, outputs) -> (N, N, 3) float RGB; p = defaults <- preset <- overrides."""
    fn: Callable[[Fields, dict, dict], np.ndarray]
    defaults: dict
    presets: dict  # preset id -> params that differ, in app order; the first is the default look, {}


def render(looks: dict[str, Look], look, preset, overrides, f: Fields, outputs):
    """The `render` of a looks_<family>.py module (tools/export_fixtures.py contract)."""
    fn, defaults, presets = looks[look]
    p = {**defaults, **presets[preset], **(overrides or {})}
    return fn(f, p, outputs)
