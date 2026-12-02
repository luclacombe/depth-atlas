"""Renderers (effects.md sections 2-4): Fields + params -> RGB float 0..1 at N x N.

Mirrors the shader structure: one function per effect, styles dispatched inside, params = defaults + preset +
overrides. Implemented: moire classic, radial, rgb, dots, woven, fringes; bands (any k); topo two-tone and ramp; scene
lines; depth. (The CLAHE-based moire engraved and topo engraving are looks_clahe.py.)

Conventions (effects.md 2): y-down, sub-samples at X = i + {0, 1/2}, fields upsampled 2x with cv2.resize
(INTER_LINEAR for the browser recipe; INTER_CUBIC = the lab, for the port regression), area-downsampled back.
Expression order and dtypes follow the lab so that injected lab fields reproduce the lab's pixels exactly.
"""
from __future__ import annotations

import cv2
import numpy as np

from .derive import Fields, shade

K = 2  # supersampling factor
INTERP = {"linear": cv2.INTER_LINEAR, "cubic": cv2.INTER_CUBIC}


# ---------------- colour helpers ----------------
def hx(h: str) -> np.ndarray:
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32) / 255


def ramp(t, stops):
    """stops: [(pos, '#rrggbb'), ...]; piecewise linear per channel (np.interp, like effects.ramp)."""
    pos = np.array([p for p, _ in stops])
    cols = np.array([[int(c[i:i + 2], 16) for i in (1, 3, 5)] for _, c in stops], np.float32) / 255
    return np.dstack([np.interp(t, pos, cols[:, i]) for i in range(3)])


def ramp3(t, c0, c1, c2, mid):
    return ramp(t, [(0, c0), (mid, c1), (1, c2)])


def comp(bg, ink, L, alpha=1.0):
    """mix(bg, ink, clamp(L, 0, 1) * alpha)."""
    a = (np.clip(L, 0, 1) * alpha)[..., None]
    return bg * (1 - a) + ink * a


def finish(sub, back, f: Fields):
    m = f.m08[..., None]
    return sub * m + back * (1 - m)


# ---------------- sampling ----------------
def upsampler(n: int, interp: str):
    def up(a):
        a = a.astype(np.float32)
        if a.ndim == 2:
            return cv2.resize(a, (n * K, n * K), interpolation=INTERP[interp])
        return np.dstack([cv2.resize(a[..., i], (n * K, n * K), interpolation=INTERP[interp])
                          for i in range(a.shape[2])])
    return up


def down(a):
    n = a.shape[0] // K
    return cv2.resize(a.astype(np.float32), (n, n), interpolation=cv2.INTER_AREA)


def subgrid(n: int):
    """Sub-sample coordinates (X, Y), y-down: X = i + s, s in {0, 1/2}."""
    M = n * K
    Y, X = np.mgrid[0:M, 0:M].astype(np.float32) / K
    return X, Y


# ---------------- shared pieces (effects.md 3) ----------------
def lines(v, width=1.3, major_every=5, minor=0.65, steep=0.7):
    """Anti-aliased lines at integer v; slope from np.gradient (central, one-sided at borders).
    Major selection uses np.round (round half to even): the shader must use roundEven to match."""
    f = np.abs(v - np.round(v))
    gy, gx = np.gradient(v)
    w = np.abs(gx) + np.abs(gy) + 1e-4
    L = np.clip(1 - f / (w * width), 0, 1)
    L *= np.clip((steep - w) / (0.5 * steep), 0, 1)
    if major_every:
        L *= np.where(np.round(v) % major_every == 0, 1.0, minor)
    return L


def scene_lines(f: Fields, n=40, n_lum=14, kd=0.15):
    vd = f.eqBg * n + f.detBg * kd + 0.5
    vl = f.lumBg * n_lum + 0.5
    return np.clip(lines(vd, 1.0, 5, 0.7, steep=0.9) + 0.6 * lines(vl, 0.9, 0, steep=0.9), 0, 1)


# ---------------- params ----------------
MOIRE_DEFAULTS = dict(style="classic", lam=5.0, Ks=11.0, kd=0.12, Kb=6.0, tilt=0.015, angle=0.0, bgDim=0.35,
                      inkMode="ramp", ink0="#c2366e", ink1="#ff8a3d", ink2="#ffe6c2", inkMid=0.5, bg="#0d1117")
MOIRE_PRESETS = {
    "sunset": {},
    "mono": dict(inkMode="solid", ink0="#e6edf3"),
    "accent": dict(ink0="#58a6ff", ink1="#bc8cff", ink2="#f778ba", inkMid=0.55),
    # the lab's 2-stop ramp #f6d77a -> #fff5e1 as a 3-stop ramp: ink1 = its midpoint (250.5, 230, 173.5) rounded to
    # hex (M2: the M1 table had #fbeec2, which is not the midpoint)
    "radial": dict(style="radial", ink0="#f6d77a", ink1="#fbe6ae", ink2="#fff5e1", inkMid=0.5),
    "rgb": dict(style="rgb"),
    "dots": dict(style="dots", inkMode="solid", ink0="#f0883e", lam=7.0),
    "woven": dict(style="woven", ink0="#f6d77a", ink1="#58a6ff", lam=6.0),
    # looks.md 3.7: the lab's moire4.fringes (its ramp and its 0.3 + 0.7 m dim), and the accent ramp
    "fringes": dict(style="fringes", ink0="#b5452f", ink1="#f6d77a", ink2="#fff5e1", inkMid=0.6, bgDim=0.3),
    "fringes-accent": dict(style="fringes", ink0="#58a6ff", ink1="#bc8cff", ink2="#f778ba", inkMid=0.55),
}

BANDS_DEFAULTS = dict(n=60, k=3, c1="#d6be88", c2="#9a4e3c", c3="#0d1117", c4="#0d1117", form=0.12,
                      bg="#0d1117", bgInk="#8f5240", bgAlpha=0.8)
BANDS_PRESETS = {
    "muted": {},
    "butter_brick": dict(c1="#f6d77a", c2="#b5452f", c3="#0d1117", bgInk="#7d8590", bgAlpha=0.45),
    "sunset_cycle": dict(n=64, k=4, c1="#0d1117", c2="#c2366e", c3="#ff8a3d", c4="#ffe6c2", bgInk="#7d8590",
                         bgAlpha=0.45),
    "coral": dict(k=2, c1="#ff6f59", c2="#0d1117", bgInk="#7d8590", bgAlpha=0.45),
}

TOPO_DEFAULTS = dict(n=60, width=1.4, minorWidth=1.2, majorEvery=5, minor=0.6, steep=0.7, gain=1.0,
                     inkMode="two-tone", majorInk="#e6edf3", minorInk="#7d8590", ink0="#58a6ff", ink1="#bc8cff",
                     ink2="#f778ba", inkMid=0.55, bg="#0d1117", bgInk="#7d8590", bgAlpha=0.5)
TOPO_PRESETS = {
    "mono": {},
    "accent": dict(inkMode="ramp", minor=0.6, gain=1.05, bgAlpha=0.45),
    # looks.md 3.2: an approximation of the lab's topo_hd (no golden, no lab regression)
    "sunset": dict(inkMode="ramp", n=70, width=1.1, minor=0.6, gain=1.15, ink0="#6e1e5a", ink1="#e65a3c",
                   ink2="#fff0d2", inkMid=0.55, bg="#0e0c22", bgAlpha=0.0),
}

DEPTH_DEFAULTS = dict(style="subject", palette="sunset", invert=False)
DEPTH_PRESETS = {  # spec order (effects.md 4.1): sunset, subject, raw; presets[0] = defaults
    "sunset": {},
    "subject": dict(palette="grey"),
    "raw": dict(style="scene", palette="grey"),
}
DEPTH_SUNSET = [(0, "#140c28"), (0.35, "#6e1e5a"), (0.6, "#e65a3c"), (0.85, "#fab45a"), (1, "#fff0d2")]


def params_for(defaults, presets, preset, overrides=None):
    p = dict(defaults)
    p.update(presets[preset])
    p.update(overrides or {})
    return p


# ---------------- moire (4.2) ----------------
def _half(x):
    """[sin(2 pi x) > 0] in exact arithmetic: 0 < frac(x) < 0.5 (float64 mod)."""
    r = np.mod(x, 1.0)
    return (r > 0) & (r < 0.5)


def cos_sin(theta, test="fract"):
    """cos / sin of a grating angle. test="fract" (the spec): values within 1e-12 of a multiple of 1/2 are snapped
    to it, as the shader's are (programs.ts cosSin, and its float32 uniforms / constants): float64 cos(pi / 2) =
    6e-17 would put the X = 0 column a hair inside a stripe, cos(pi / 3) = 0.5000000000000001 would decide the
    exact boundaries u = Y / 2 of column 0 differently from the shader. test="sin": the lab's plain np.cos /
    np.sin, for the port regression."""
    c, s = np.cos(theta), np.sin(theta)  # np.float64: keeps u, v in float64 (a Python float would make them float32)
    if test != "sin":
        c, s = (np.round(2 * x) / 2 if abs(2 * x - np.round(2 * x)) < 2e-12 else x for x in (c, s))
    return c, s


def _grating(X, Y, F, lam, theta=0.0, tilt=0.015, test="fract"):
    """Classic moire coverage at sub-samples. test="fract" (default, the spec since M1): exact-arithmetic test, as
    the shader does it. float64 sin at exact multiples of pi returns +-1e-16 with a pseudo-random sign; at lam = 5
    every sub-row Y = 2.5k sits exactly on a carrier boundary, so sin decided whole sub-rows at random (205 of 1024
    pixel rows, 6/255 mean error). test="sin" reproduces the lab (moire4) bit for bit, for the port regression."""
    c, s = cos_sin(theta, test)
    u = Y * c + X * s
    v = X * c - Y * s
    if test == "sin":
        g1 = np.sin(2 * np.pi * u / lam) > 0
        g2 = np.sin(2 * np.pi * (u / lam + v / lam * tilt + F)) > 0
    else:
        g1 = _half(u / lam)
        g2 = _half(u / lam + v / lam * tilt + F)
    return (g1 & g2).astype(np.float32)


def moire_phase(f: Fields, p, bend=None):
    """F = Kb * depth + m15 * (Ks * eq + kd * detail), composed at texel resolution and THEN interpolated
    (the lab upsamples F, not its inputs; m15 * eq is not linear, so the shader must interpolate F).
    bend: the rgb style's per-channel factor s_k on the subject term (lab moire4.rgb: bg + m * sub * k)."""
    sub = f.eq * p["Ks"] + f.detail * p["kd"]
    if bend is None:
        return f.depth * p["Kb"] + f.m15 * sub
    return f.depth * p["Kb"] + f.m15 * sub * bend


def _ink(f: Fields, p):
    if p["inkMode"] == "ramp":
        return ramp3(f.eq, p["ink0"], p["ink1"], p["ink2"], p["inkMid"])
    return hx(p["ink0"])


def _dimmed(f: Fields, p, cov):
    """comp(bg, ink, P * dim), dim = bgDim + (1 - bgDim) * m15 (classic, radial)."""
    bd = p["bgDim"]
    return comp(hx(p["bg"]), _ink(f, p), cov * (bd + (1 - bd) * f.m15))


def _moire_classic(f: Fields, p, up, test="fract"):
    F = up(moire_phase(f, p))
    X, Y = subgrid(f.size)
    cov = down(_grating(X, Y, F, p["lam"], np.deg2rad(p["angle"]) if p["angle"] else 0.0, p["tilt"], test))
    return _dimmed(f, p, cov)


def _moire_radial(f: Fields, p, up, test="fract"):
    """Concentric rings vs rings pushed by the phase field (lab moire4.radial):
    P = [sin(2 pi r / lam) > 0] AND [sin(2 pi (r / lam + F)) > 0], r = |(X, Y) - (N/2, N/2)|. The lab takes r in
    float32 (hypot of the float32 grids); the spec path takes it in float64, closer to exact arithmetic."""
    F = up(moire_phase(f, p))
    X, Y = subgrid(f.size)
    lam = p["lam"]
    if test == "sin":
        r = np.hypot(X - f.size / 2, Y - f.size / 2)
        cov = (np.sin(2 * np.pi * r / lam) > 0) & (np.sin(2 * np.pi * (r / lam + F)) > 0)
    else:
        r = np.hypot(X.astype(np.float64) - f.size / 2, Y.astype(np.float64) - f.size / 2)
        cov = _half(r / lam) & _half(r / lam + F)
    return _dimmed(f, p, down(cov.astype(np.float32)))


RGB_CHANNELS = ((0, 1.0), (np.pi / 3, 1.2), (2 * np.pi / 3, 1.4))  # (theta, bend s_k) for R, G, B


def _moire_rgb(f: Fields, p, up, test="fract"):
    """Three classic gratings at 0 / 60 / 120 deg, one per channel, each bent by a different amount (lab
    moire4.rgb): out = clamp(bg + 0.95 * (g0, g1, g2) * (0.3 + 0.7 * m15))."""
    X, Y = subgrid(f.size)
    chans = [down(_grating(X, Y, up(moire_phase(f, p, k)), p["lam"], th, p["tilt"], test)) for th, k in RGB_CHANNELS]
    v = np.dstack(chans) * (0.3 + 0.7 * f.m15)[..., None]
    return np.clip(hx(p["bg"]) + v * 0.95, 0, 1)


def _moire_dots(f: Fields, p, up, test="fract"):
    """Two dot screens, one shifted by the phase field and rotated 3 deg (lab moire4.dots): a rosette moire.
    d = |fract(...) - 0.5|^2 < 0.05 has no sin, so the lab and the spec test are the same code."""
    F = up(moire_phase(f, p))
    X, Y = subgrid(f.size)
    lam = p["lam"]
    d1 = ((X / lam) % 1 - 0.5) ** 2 + ((Y / lam) % 1 - 0.5) ** 2 < 0.05
    a = np.deg2rad(3)
    Xr, Yr = X * np.cos(a) - Y * np.sin(a), X * np.sin(a) + Y * np.cos(a)
    d2 = ((Xr / lam + F * 0.5) % 1 - 0.5) ** 2 + ((Yr / lam + F * 0.5) % 1 - 0.5) ** 2 < 0.05
    v = down((d1 | d2).astype(np.float32))  # union: two halftone screens printed on top of each other
    return comp(hx(p["bg"]), hx(p["ink0"]), np.clip(v * 1.3, 0, 1) * (0.3 + 0.7 * f.m15))


def _moire_woven(f: Fields, p, up, test="fract"):
    """Horizontal (F) and vertical (0.8 F) classic moires layered (lab moire4.woven):
    out = comp(comp(bg, ink1, 0.85 vv), ink0, 0.9 h) * (0.35 + 0.65 m15)."""
    X, Y = subgrid(f.size)
    F = moire_phase(f, p)
    h = down(_grating(X, Y, up(F), p["lam"], 0.0, p["tilt"], test))
    vv = down(_grating(X, Y, up(F * 0.8), p["lam"], np.pi / 2, p["tilt"], test))
    out = comp(hx(p["bg"]), hx(p["ink1"]), vv * 0.85)
    out = comp(out, hx(p["ink0"]), h * 0.9)
    return out * (0.35 + 0.65 * f.m15)[..., None]


def _moire_fringes(f: Fields, p, up, test="fract"):
    """Mostly the beat between two gratings, a hint of the carrier (looks.md 3.7; lab moire4.fringes). With the
    classic u, v and a = u / lam, b = v / lam * tilt + F:
    p = (0.5 + 0.5 sin(2 pi a)) (0.5 + 0.5 sin(2 pi (a + b))), beat = clamp(2.6 (0.25 + 0.125 cos(2 pi b))),
    out = comp(bg, ink, (0.75 beat + 0.25 p) * dim). The lab blurs p by 0.7 lam instead, which keeps only the
    difference term of p, the cos above; the two differ where F changes within a few pixels (silhouettes).
    sin and cos take the fractional part of their argument first, as the shader does."""
    F = up(moire_phase(f, p))
    X, Y = subgrid(f.size)
    c, s = cos_sin(np.deg2rad(p["angle"]) if p["angle"] else 0.0, test)
    lam = p["lam"]
    a = (Y * c + X * s) / lam
    b = (X * c - Y * s) / lam * p["tilt"] + F
    cyc = lambda x: 2 * np.pi * np.mod(x, 1.0)
    carrier = (0.5 + 0.5 * np.sin(cyc(a))) * (0.5 + 0.5 * np.sin(cyc(a + b)))
    beat = np.clip(2.6 * (0.25 + 0.125 * np.cos(cyc(b))), 0, 1)
    return _dimmed(f, p, down((0.75 * beat + 0.25 * carrier).astype(np.float32)))


MOIRE_STYLES = {"classic": _moire_classic, "radial": _moire_radial, "rgb": _moire_rgb, "dots": _moire_dots,
                "woven": _moire_woven, "fringes": _moire_fringes}


def moire(f: Fields, p, interp="linear", grating="fract"):
    style = p["style"]
    if style not in MOIRE_STYLES:
        raise NotImplementedError(f"moire style {style!r} (effects.md 4.2)")
    return MOIRE_STYLES[style](f, p, upsampler(f.size, interp), grating)


# ---------------- bands (4.3) ----------------
def bands(f: Fields, p, interp="linear"):
    cols = [hx(p[f"c{i + 1}"]) for i in range(int(p["k"]))]
    up = upsampler(f.size, interp)
    v2 = up(f.eq * p["n"] + 0.5)
    idx = (np.floor(v2) % len(cols)).astype(int)
    out = np.zeros(v2.shape + (3,), np.float32)
    for i, c in enumerate(cols):
        out = np.where((idx == i)[..., None], c, out)
    out = down(out)
    form = p["form"]
    if form:
        out *= (1 - form) + form * shade(f.normal)[..., None]
    back = comp(hx(p["bg"]), hx(p["bgInk"]), scene_lines(f), p["bgAlpha"])
    return finish(out, back, f)


# ---------------- topo (4.4) ----------------
def topo(f: Fields, p, interp=None):
    v = f.eq * p["n"] + 0.5
    bg = hx(p["bg"])
    if p["inkMode"] == "two-tone":
        Lmaj = lines(v, p["width"], p["majorEvery"], 0.0, p["steep"])
        Lmin = lines(v, p["minorWidth"], 0, steep=p["steep"]) - Lmaj
        sub = comp(comp(bg, hx(p["minorInk"]), Lmin), hx(p["majorInk"]), Lmaj)
    else:
        ink = ramp3(f.eq, p["ink0"], p["ink1"], p["ink2"], p["inkMid"])
        sub = comp(bg, ink, lines(v, p["width"], p["majorEvery"], p["minor"], p["steep"]) * p["gain"])
    back = comp(bg, hx(p["bgInk"]), scene_lines(f), p["bgAlpha"])
    return finish(sub, back, f)


# ---------------- depth (4.1) ----------------
def depth(f: Fields, p, interp=None):
    """subject: eq * mask (the raw soft mask, as the lab's raw_subject; texture T2.w; 1 on the subject fallback)."""
    t = f.depth if p["style"] == "scene" else f.eq * f.mask
    if p["invert"]:
        t = 1 - t
    if p["palette"] == "grey":
        return np.dstack([t] * 3)
    return ramp(t, DEPTH_SUNSET)


EFFECTS = {
    "moire": (moire, MOIRE_DEFAULTS, MOIRE_PRESETS),
    "bands": (bands, BANDS_DEFAULTS, BANDS_PRESETS),
    "topo": (topo, TOPO_DEFAULTS, TOPO_PRESETS),
    "depth": (depth, DEPTH_DEFAULTS, DEPTH_PRESETS),
}


def render(effect: str, f: Fields, preset: str | None = None, overrides=None, interp="linear", grating="fract"):
    """grating: moire's sub-sample test, "fract" (spec) or "sin" (the lab, for the port regression)."""
    fn, defaults, presets = EFFECTS[effect]
    p = params_for(defaults, presets, preset or next(iter(presets)), overrides)
    return fn(f, p, interp, grating) if effect == "moire" else fn(f, p, interp)


def to8(a):
    """Lab quantisation (floor). Goldens: see to8_round."""
    return (np.clip(a, 0, 1) * 255).astype(np.uint8)


def to8_round(a):
    return np.round(np.clip(a, 0, 1) * 255).astype(np.uint8)


def golden(image, depth, mask, effect, preset, size=512, overrides=None):
    """Parity golden (foundation.md 5, effects.md 5): fields derived from the QUANTISED signals, float32 like the
    RGBA32F textures, spec division rule, bilinear upsampling; rendered at 1024, rounded to uint8, then
    area-downsampled to `size` (the order the browser follows: RGBA8 render, then downscale)."""
    from .derive import derive, quantise

    d, m = quantise(depth, mask)
    f = derive(image, d, m).as_float32()
    out8 = to8_round(render(effect, f, preset, overrides, interp="linear"))
    if size == out8.shape[0]:
        return out8
    return np.round(cv2.resize(out8.astype(np.float32), (size, size), interpolation=cv2.INTER_AREA)).astype(np.uint8)
