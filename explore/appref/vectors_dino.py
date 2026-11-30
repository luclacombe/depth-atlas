"""Unit-test vectors for the DINO field group (app/src/render/fields/dino.ts and its helpers), a set of the
tools/export_test_vectors.py registry:

    uv run --project explore python tools/export_test_vectors.py dino
"""
from __future__ import annotations

import numpy as np
from scipy.ndimage import gaussian_filter

from . import dino as D
from . import signals_onnx as so
from .derive import derive

OUT = "app/src/render/testdata/dino"


def hash_image(n):
    """Integer hash in 0..1 plus a bright block: rebuilt bit for bit by the test instead of shipping 4 MB."""
    y, x = np.mgrid[0:n, 0:n]
    a = ((x * 7919 + y * 104729) % 1013 / 1013).astype(np.float32)
    a[n * 3 // 10 : n * 7 // 10, n // 5 : n * 4 // 5] += np.float32(0.5)
    return a


def resize_case():
    """cv2 INTER_CUBIC up (non-integer ratios, clamped borders, negative lobes) and INTER_AREA down at
    non-integer ratios, incl. the two the group uses (1024 -> 37 patches, 1024 -> 48 blocks)."""
    rng = np.random.default_rng(1)
    small = rng.standard_normal((5, 7)).astype(np.float32)
    patches = gaussian_filter(rng.standard_normal((37, 37)), 1).astype(np.float32) * 20
    big = hash_image(1024)
    mid = rng.random((97, 101)).astype(np.float32)
    arrays = dict(small=small, cubicSmall=D.resize_cubic(small, 23, 19), patches=patches,
                  cubicPatches=D.resize_cubic(patches, 256, 256), mid=mid, areaMid=D.resize_area(mid, 48, 37),
                  area37=D.resize_area(big, 37, 37), area48=D.resize_area(big, 48, 48))
    return arrays, {}


def box_case():
    """cv2.blur 17 x 17 (reflect-101) on a non-square image and on one smaller than the window (multiple
    reflections), and the guided filter."""
    rng = np.random.default_rng(2)
    a = rng.random((33, 40)).astype(np.float32)
    tiny = rng.random((6, 10)).astype(np.float32)
    I = gaussian_filter(rng.random((64, 64)), 2).astype(np.float32)
    p = (rng.random((64, 64)) * 4 - 2).astype(np.float32)
    arrays = dict(a=a, boxA=D.box(a, 8), tiny=tiny, boxTiny=D.box(tiny, 8), I=I, p=p, guided=D.guided(I, p))
    return arrays, {}


def eigen_case():
    """Full symmetric eigendecomposition (numpy eigh, float64, sign rule) of a random matrix and of one with
    close eigenvalues, and principal axes of a selection of rows."""
    rng = np.random.default_rng(3)
    A = rng.standard_normal((24, 24))
    f32 = lambda M: M.astype(np.float32).astype(np.float64)  # what the test reads back
    A = f32(A + A.T)
    Q, _ = np.linalg.qr(rng.standard_normal((24, 24)))
    B = f32(Q @ np.diag(np.r_[10, 9, 5, 4.999, 4.998, 4.997, np.linspace(1, 0, 18)]) @ Q.T)
    B = np.triu(B) + np.triu(B, 1).T  # exactly symmetric after the float32 rounding
    out = {}
    for name, S in (("A", A), ("B", B)):
        w, V = np.linalg.eigh(S)
        out[name] = S
        out[name + "Values"] = w[::-1]
        out[name + "Vectors"] = D.sign_rule(V[:, ::-1]).T  # row j = component j
    X = f32(rng.standard_normal((90, 20)) @ rng.standard_normal((20, 20)))
    sel = rng.random(90) > 0.3
    mu, V, var = D.principal_axes(X.astype(np.float32), sel)
    out.update(X=X, sel=sel, mean=mu, axes=V.T, variances=var)
    return out, dict(n=24, rows=90, dims=20)


def synthetic_inputs(n=64, g=9, dims=16, seed=4):
    """A disc subject on a gradient, and features that differ inside / outside it and vary smoothly."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:n, 0:n].astype(np.float64) / n
    r = np.hypot(x - 0.5, y - 0.45)
    mask = np.clip((0.3 - r) * n / 2 + 0.5, 0, 1).astype(np.float32)
    lum = np.clip(0.6 * x + 0.3 * np.sin(9 * y) * (r < 0.3) + 0.05 * rng.random((n, n)), 0, 1).astype(np.float32)
    eq = np.clip(1 - r * 2, 0, 1).astype(np.float32)
    py, px = np.mgrid[0:g, 0:g] / g
    basis = rng.standard_normal((6, dims))
    fields = np.stack([px, py, np.hypot(px - 0.5, py - 0.45) < 0.3, np.sin(6 * px), px * py, np.cos(5 * py)], -1)
    feats = (fields @ basis + 0.2 * rng.standard_normal((g, g, dims))).astype(np.float16)
    return lum, eq, mask, feats


def group_arrays(lum, eq, mask, feats):
    out = D.dino_group(lum, eq, mask, feats)
    return dict(lum=lum, eq=eq, mask=mask, feats=feats.astype(np.float32), uD0=out["uD0"], uD1=out["uD1"],
                uBlocks=out["uBlocks"], axes=out["axes"].T, variances=out["variances"])


def synthetic_case():
    lum, eq, mask, feats = synthetic_inputs()
    return group_arrays(lum, eq, mask, feats), dict(n=64, grid=9, dims=16)


def scene_case():
    """Scene mode: mask = 1, every patch selected."""
    lum, eq, _, feats = synthetic_inputs()
    return group_arrays(lum, eq, np.ones_like(lum), feats), dict(n=64, grid=9, dims=16)


def flat_case():
    """Identical features: zero covariance, every projection 0, every normalisation divides by 0 -> zeros."""
    lum, eq, mask, _ = synthetic_inputs()
    feats = np.full((9, 9, 16), 0.25, np.float16)
    return group_arrays(lum, eq, mask, feats), dict(n=64, grid=9, dims=16)


def tiny_case():
    """A subject covering about 4 of the 81 patches: fewer than 7, so the PCA uses all of them."""
    lum, eq, _, feats = synthetic_inputs()
    mask = np.zeros_like(lum)
    mask[:14, :14] = 1
    return group_arrays(lum, eq, mask, feats), dict(n=64, grid=9, dims=16)


def fixture_a_case():
    """Fixture a (1024; fields from the quantised fixture files, as the app derives them) at 4096 seeded pixels,
    the 48 x 48 blocks whole, and the principal axes."""
    out = so.load_outputs("a")
    feats = out["features"]
    f = derive(so.load_image("a"), out["depth"], out["mask-person"]).as_float32()
    out = D.dino_group(f.lum, f.eq, f.mask, feats)
    idx = np.sort(np.random.default_rng(42).choice(1024 * 1024, 4096, replace=False))
    arrays = dict(index=idx.astype(np.float32),
                  uD0=out["uD0"].reshape(-1, 4)[idx], uD1=out["uD1"].reshape(-1, 4)[idx],
                  uBlocks=out["uBlocks"], axes=out["axes"].T, variances=out["variances"])
    # The features this was made from, so the test can tell stale vectors from a real regression.
    extra = dict(n=1024, grid=37, dims=int(feats.shape[-1]), featuresSum=float(feats.astype(np.float64).sum()),
                 selected=int(out["selected"].sum()))
    return arrays, extra


CASES = dict(resize=resize_case, box=box_case, eigen=eigen_case, synthetic=synthetic_case, scene=scene_case,
             flat=flat_case, tiny=tiny_case, fixture_a=fixture_a_case)
