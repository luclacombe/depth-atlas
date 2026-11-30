"""DINO field group (engine.md section 4.2): DINOv2 patch features reduced to colour fields.

Python twin of `app/src/render/fields/dino.ts`. The lab's browser recipe (`m4_looks.dino_fields`, normalised as
`round2.S.dino_rgb`), with the exactness choices of engine.md 4.2: float64 covariance and `numpy.linalg.eigh`
instead of the lab's float32 SVD, and a sign rule on each component. Everything after the projection is float32,
as in the lab (cv2 resizes, the guided filter, the percentile normalisation).
"""
from __future__ import annotations

import cv2
import numpy as np

from appref.derive import blur, safe_div

K = 6  # principal components kept
GUIDE_R, GUIDE_EPS = 8, 1e-3
BLOCKS = 48  # dino-blocks grid


def resize_cubic(a, w, h):
    return cv2.resize(np.asarray(a, np.float32), (w, h), interpolation=cv2.INTER_CUBIC)


def resize_area(a, w, h):
    return cv2.resize(np.asarray(a, np.float32), (w, h), interpolation=cv2.INTER_AREA)


def box(a, r):
    """Mean over a (2r + 1)^2 window, reflect-101 borders (cv2.blur's default)."""
    return cv2.blur(a, (2 * r + 1, 2 * r + 1))


def guided(I, p, r=GUIDE_R, eps=GUIDE_EPS):
    """He et al. guided filter: edge-aware smoothing of p using guide I (the lab's `round2.guided`, float32)."""
    mI, mp = box(I, r), box(p, r)
    a = (box(I * p, r) - mI * mp) / (box(I * I, r) - mI * mI + eps)
    return box(a, r) * I + box(mp - a * mI, r)


def sign_rule(V):
    """Flip each column so its largest-magnitude entry (first one on ties) is positive."""
    idx = np.argmax(np.abs(V), axis=0)
    return V * np.where(V[idx, np.arange(V.shape[1])] < 0, -1.0, 1.0)


def principal_axes(X, sel, k=K):
    """Top-k principal axes of the selected rows of X (float64): (mean, axes dims x k, variances k), by
    decreasing variance, sign rule applied."""
    Xs = np.asarray(X, np.float64)[sel]
    mu = Xs.mean(0)
    Xc = Xs - mu
    C = Xc.T @ Xc / max(len(Xs) - 1, 1)
    w, V = np.linalg.eigh(C)  # ascending
    return mu, sign_rule(V[:, ::-1][:, :k]), w[::-1][:k]


def patch_selection(mask, g, k=K):
    """Patches whose area-resized mask is > 0.5; all of them if fewer than k + 1 (scene mode has mask = 1)."""
    sel = resize_area(mask, g, g).reshape(-1) > 0.5
    return sel if sel.sum() >= k + 1 else np.ones_like(sel)


def normalise(c, M):
    """(c - p2) / (p98 - p2) over the subject pixels, clipped 0..1 (the lab's `dino_rgb`)."""
    vals = c[M] if M.any() else c.ravel()
    lo, hi = np.percentile(vals, [2, 98])
    return np.clip(safe_div(c - lo, hi - lo), 0, 1)


def dino_group(lum, eq, mask, feats):
    """lum, eq, mask: n x n float32 (GroupFields); feats: grid x grid x dims (float16 or float32).

    Returns the three textures as arrays: uD0 n x n x 4 (g0, g1, g2, blur(g0, 2)), uD1 n x n x 4 (r0, r1, r2,
    blur(eq * mask, 1)), uBlocks 48 x 48 x 4 (b3, b4, b5, block mask), plus the PCA for the tests.
    """
    n = lum.shape[0]
    g, _, dims = feats.shape
    X = np.asarray(feats, np.float32).reshape(-1, dims)
    if not np.isfinite(X).all():
        raise ValueError("dino: features are not finite")
    sel = patch_selection(mask, g)
    mu, V, var = principal_axes(X, sel)
    comps = ((X.astype(np.float64) - mu) @ V).astype(np.float32).reshape(g, g, K)

    lum = np.asarray(lum, np.float32)
    up = [resize_cubic(comps[..., i], n, n) for i in range(K)]
    M = mask > 0.5
    gd = [normalise(guided(lum, u), M) for u in up]
    raw = [normalise(up[i], M) for i in range(3)]
    D0 = np.dstack(gd[:3] + [blur(gd[0], 2)])
    D1 = np.dstack(raw + [blur(eq * mask, 1)])
    blocks = np.dstack([resize_area(gd[i], BLOCKS, BLOCKS) for i in (3, 4, 5)]
                       + [resize_area(mask, BLOCKS, BLOCKS)])
    return dict(uD0=D0.astype(np.float32), uD1=D1.astype(np.float32), uBlocks=blocks.astype(np.float32),
                axes=V, variances=var, selected=sel)
