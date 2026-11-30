"""T3 test vectors (engine.md 4.1) for app/src/render/derive.ts: lumN, on top of the v0 derive cases that
tools/export_test_vectors.py writes to the same folder. A vectors module of that registry (contract there):

    uv run --project explore python tools/export_test_vectors.py derive
"""
from __future__ import annotations

import numpy as np
from scipy.ndimage import gaussian_filter

from . import signals_onnx as so
from .derive import derive

OUT = "app/src/render/testdata/derive"


def t3():
    """lumN of a synthetic 64 x 64 photo (ramps and noise), and of a flat one (zero range: 0, never NaN)."""
    rng = np.random.default_rng(0)
    n = 64
    y, x = np.mgrid[0:n, 0:n].astype(np.float64)
    img = np.dstack([x / n, 0.5 + 0.5 * np.sin(y / 5), gaussian_filter(rng.random((n, n)), 1.5)]) * 255
    img = np.clip(img, 0, 255).astype(np.uint8)
    depth = rng.random((n, n)).astype(np.float32)
    mask = np.zeros((n, n), np.float32)  # lumN ignores the mask: the subject fallback must not change it
    f = derive(img, depth, mask).as_float32()
    return dict(image=img.astype(np.float32), depth=depth, maskIn=mask, lumN=f.lumN), dict(n=n)


def t3_fixture_a():
    """lumN of fixture a at the 4096 seeded pixels of the v0 `fixture_a` case."""
    out = so.load_outputs("a")
    f = derive(so.load_image("a"), out["depth"], out["mask-person"]).as_float32()
    idx = np.sort(np.random.default_rng(42).choice(1024 * 1024, 4096, replace=False))
    return dict(index=idx.astype(np.float32), lumN=f.lumN.ravel()[idx]), dict(n=1024, fixture="a")


CASES = dict(t3=t3, t3_fixture_a=t3_fixture_a)
