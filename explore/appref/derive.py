"""Derive step (effects.md section 1): RawSignals -> float fields at N x N.

Pure functions. Dtypes follow the lab (`round2.S`, `round3`, `topo_variants.scene_lines`) so the renderers can be
checked against the lab bit for bit; the browser uses float32 textures, see `Fields.as_float32`.
"""
from __future__ import annotations

from dataclasses import dataclass, fields as dc_fields, replace

import numpy as np
from scipy.ndimage import gaussian_filter

LUM_W = np.array([0.299, 0.587, 0.114], np.float32)
LIGHT = (-0.5, -0.6, 0.65)  # shade() light direction (effects.py)
NORMAL_K = 500.0
MIN_FRACTION = 0.01  # subject / background fallbacks below 1% of pixels


def blur(a, s):
    """Gaussian, sigma s px, radius int(4s + 0.5), reflect borders (scipy defaults)."""
    return gaussian_filter(a, s)


def pct(a, q):
    return np.percentile(a, q)


TINY = 1e-6  # a std or range below this counts as zero (float32 blurs in the browser leave ulp-level noise)


def safe_div(a, b, eps=0.0):
    """a / b, or 0 where |b| < TINY (spec: divisions by a zero std or zero range return 0; a threshold, not exact
    equality, so ulp noise in a float32 implementation cannot be amplified to +-1).
    eps > 0 reproduces the lab instead: a / (b + eps)."""
    if eps:
        return a / (b + eps)
    b = np.asarray(b)
    ok = np.abs(b) >= TINY
    if b.ndim == 0:
        return a / b if ok else np.zeros_like(a)
    return np.where(ok, a / np.where(ok, b, 1), 0)


def quantise(depth, mask):
    """What fixtures store and the browser reads (foundation.md 5): depth.u16 and mask.u8, rounded, as floats."""
    d = np.round(np.clip(depth, 0, 1) * 65535) / 65535
    m = np.round(np.clip(mask, 0, 1) * 255) / 255
    return d.astype(np.float32), m.astype(np.float32)


def rank(values, ref):
    """searchsorted-left of `values` in sorted `ref`, divided by len(ref)."""
    srt = np.sort(ref)
    return np.searchsorted(srt, values) / len(srt)


def shade(n, light=LIGHT):
    l = np.array(light) / np.linalg.norm(light)
    return np.clip((n * l).sum(2), 0, 1)


def subject_set(mask):
    M = mask > 0.5
    if M.sum() < MIN_FRACTION * mask.size:
        return np.ones_like(M), True
    return M, False


def ds_field(depth, M, eps=0.0):
    lo, hi = pct(depth[M], [2, 99.8])
    return np.clip(safe_div(depth - lo, hi - lo, eps), 0, 1)


def eq_field(ds, M):
    return np.clip(0.7 * rank(ds, ds[M]) + 0.3 * ds, 0, 1)


def detail_from_depth(depth, M, eps=0.0):
    """[browser] h = depth - blur(depth, 10); h /= std(h[M]); detail = clamp(blur(h, 1.5), -2.5, 2.5)."""
    h = depth - blur(depth, 10)
    h = safe_div(h, h[M].std(), eps)
    return np.clip(blur(h, 1.5), -2.5, 2.5)


def detail_masked(depth, mask, sigma=10, interior_sigma=6):
    """[browser] The spec's `detail` (effects.md 1, adopted after M0): subject-only high-pass. The local mean is a
    mask-normalised blur blur(depth * w) / blur(w), so the subject/background depth step at the silhouette does not
    leak in, and the scale is the std over the subject interior (blur(mask, 6) > 0.99) rather than over a set
    dominated by the rim. If the interior is under 0.5% of pixels, the std is taken over w instead."""
    w = (mask > 0.5).astype(np.float32)
    lo = blur(depth * w, sigma) / np.maximum(blur(w, sigma), 1e-6)
    h = np.where(w > 0, depth - lo, 0)
    inner = blur(mask, interior_sigma) > 0.99
    sel = inner if inner.sum() > 0.005 * mask.size else w > 0
    h = safe_div(h, h[sel].std()) if sel.any() else h
    return np.clip(blur(h, 1.5), -2.5, 2.5)


def normals_from_ds(ds, k=NORMAL_K, sigma=1.5):
    """[browser] n = normalize(-k dx, -k dy, 1) of blur(ds, 1.5); np.gradient (central, one-sided at borders), y-down."""
    g = blur(ds, sigma)
    gy, gx = np.gradient(g)
    n = np.dstack([-k * gx, -k * gy, np.ones_like(g)])
    return n / np.linalg.norm(n, axis=2, keepdims=True)


def eq_bg_field(depth, bg):
    d = blur(depth, 1.2)
    return rank(d, d[bg])


def det_bg_from_depth(depth, bg, eps=0.0):
    """[browser] h = blur(depth - blur(depth, 8), 1.2); detBg = clamp(h / std(h[bg]), -3, 3)."""
    h = blur(depth - blur(depth, 8), 1.2)
    return np.clip(safe_div(h, h[bg].std(), eps), -3, 3)


def lum_n_field(lum):
    """T3's lumN (engine.md 4.1): luminance stretched over the whole image, the lab's `bayer_hd` (its 1e-6, not
    safe_div: the divisor is a range plus 1e-6, never zero). In float64, where the lab stays in float32: the browser's
    selection percentile (core/numeric.ts) is numpy's float64 one, and the two differ by float32 rounding only."""
    lum = np.asarray(lum, np.float64)
    return np.clip((lum - pct(lum, 2)) / (np.ptp(lum) + 1e-6), 0, 1)


def lum_bg_field(lum, bg, eps=0.0):
    l = blur(lum, 2.5)
    lo, hi = pct(l[bg], [1, 99])
    return np.clip(safe_div(l - lo, hi - lo, eps), 0, 1)


@dataclass
class Fields:
    """Derived fields at N x N (texture packing in the browser: T0 depth/eq/m15/m08, T1 detail/eqBg/detBg/lumBg,
    T2 normal + mask, T3 lumN/ds)."""
    depth: np.ndarray
    eq: np.ndarray
    m15: np.ndarray
    m08: np.ndarray
    detail: np.ndarray
    eqBg: np.ndarray
    detBg: np.ndarray
    lumBg: np.ndarray
    normal: np.ndarray  # N x N x 3
    # mask: RawSignals.mask (T2.a, the depth effect's subject style); lumN, ds: T3; lum: not a texture
    mask: np.ndarray | None = None
    lum: np.ndarray | None = None
    ds: np.ndarray | None = None
    lumN: np.ndarray | None = None
    subject_fallback: bool = False
    background_fallback: bool = False

    @property
    def size(self):
        return self.depth.shape[0]

    def as_float32(self):
        """What the browser's RGBA32F textures hold."""
        kw = {f.name: (getattr(self, f.name).astype(np.float32) if isinstance(getattr(self, f.name), np.ndarray)
                       else getattr(self, f.name)) for f in dc_fields(self)}
        return replace(self, **kw)


def derive(image, depth, mask, *, detail=None, normal=None, det_bg=None, eps=0.0) -> Fields:
    """image: N x N x 3 float 0..1 (or uint8); depth, mask: N x N float 0..1.

    detail / normal / det_bg: optional injected fields (the lab's Marigold-based ones) instead of the [browser]
    depth-derived versions (detail: `detail_masked`; `detail_from_depth` is the pre-M0 spec formula, kept for tests). Injected det_bg is clamped to [-3, 3] here, as the lab clamps it inside scene_lines.
    """
    if image.dtype == np.uint8:
        image = image.astype(np.float32) / 255
    depth = np.asarray(depth, np.float32)
    mask = np.asarray(mask, np.float32)
    lum = image @ LUM_W

    M, sub_fb = subject_set(mask)
    # Subject fallback (effects.md 1): no person found -> the whole frame is the subject, i.e. mask = 1 for ds, eq,
    # detail, m15, m08 and the depth effect's subject style. Background fields still use the real mask.
    smask = np.ones_like(mask) if sub_fb else mask
    ds = ds_field(depth, M, eps)
    eq = eq_field(ds, M)
    if detail is None:
        detail = detail_masked(depth, smask)
    if normal is None:
        normal = normals_from_ds(ds)

    bg = mask < 0.5
    bg_fb = bg.sum() < MIN_FRACTION * mask.size
    if bg_fb:
        eq_bg = np.zeros(mask.shape, np.float64)
        det_bg = np.zeros(mask.shape, np.float64)
        lum_bg = np.full(mask.shape, 0.5, np.float64)
    else:
        eq_bg = eq_bg_field(depth, bg)
        det_bg = det_bg_from_depth(depth, bg, eps) if det_bg is None else np.clip(det_bg, -3, 3)
        lum_bg = lum_bg_field(lum, bg, eps)

    return Fields(depth=depth, eq=eq, m15=blur(smask, 1.5), m08=blur(smask, 0.8), detail=detail, eqBg=eq_bg,
                  detBg=det_bg, lumBg=lum_bg, normal=normal, mask=smask, lum=lum, ds=ds, lumN=lum_n_field(lum),
                  subject_fallback=bool(sub_fb), background_fallback=bool(bg_fb))
