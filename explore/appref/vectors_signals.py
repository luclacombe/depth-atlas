"""Signals test vectors (engine.md 3.6): each task's preprocessing and postprocessing from signals_onnx, on small
inputs, for the unit tests in app/src/signals/. A vectors module of tools/export_test_vectors.py (contract there)."""
from __future__ import annotations

import cv2
import numpy as np
from scipy.ndimage import gaussian_filter

from . import signals_onnx as so

OUT = "app/src/signals/testdata"


def _image(rng=None):
    """80 x 96 RGB with smooth ramps, noise and a hard-edged patch (exercises the filters' negative lobes)."""
    rng = rng or np.random.default_rng(3)
    h, w = 80, 96
    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    img = np.dstack([x / w, 0.5 + 0.5 * np.sin(y / 4), gaussian_filter(rng.random((h, w)), 1.0) * 1.6])
    img = np.clip(img * 255, 0, 255).astype(np.uint8)
    img[10:14, 50:60] = [255, 0, 128]
    return img


def preprocess():
    """v0: depth and mask preprocessing (Pillow bicubic / bilinear, mean/std, NCHW), cv2 bilinear upsampling and
    depth normalisation on a small non-square image."""
    rng = np.random.default_rng(3)
    img = _image(rng)
    small = gaussian_filter(rng.random((10, 12)), 1).astype(np.float32)
    raw = (gaussian_filter(rng.random((37, 41)), 3) * 7 - 2).astype(np.float32)
    arrays = dict(
        image=img.astype(np.float32),
        depthIn=so.preprocess_depth(img, 42),  # [1, 3, 42, 42]
        maskIn=so.preprocess_mask(img, shortest=40, multiple=8),  # [1, 3, 40, 48]
        small=small,
        up=cv2.resize(small, (41, 37), interpolation=cv2.INTER_LINEAR),
        raw=raw,
        normalised=so.normalise(raw),
    )
    return arrays, dict(h=80, w=96, mask_dims=[1, 3, 40, 48])


def edges():
    """TEED: the crop as is, BGR minus the BGR mean, NCHW; the p50..p99.5 stretch of a raw output (floor 0.44)."""
    img = _image()
    rng = np.random.default_rng(4)
    t = gaussian_filter(rng.random((37, 41)), 1.5)
    raw = (0.44 + 0.55 * ((t - t.min()) / (t.max() - t.min())) ** 4).astype(np.float32)  # mostly near the floor
    arrays = dict(image=img.astype(np.float32), edgesIn=so.preprocess_edges(img), raw=raw,
                  stretched=so.stretch_edges(raw))
    return arrays, dict(h=80, w=96, raw_dims=[37, 41])


def mask_object():
    """BiRefNet: the 512 export's resize (Pillow bilinear, antialiased; here 80 -> 32) and the 1024 export's
    as-is input, ImageNet mean/std, NCHW; sigmoid of a logit map, bilinear up to 40, clamp."""
    sq = _image()[:, :80]
    rng = np.random.default_rng(5)
    logits = (gaussian_filter(rng.random((16, 16)), 2) * 60 - 30).astype(np.float32)
    arrays = dict(image=sq.astype(np.float32), objectIn=so.preprocess_object(sq, 32),
                  objectAsIs=so.preprocess_object(sq, 80), logits=logits,
                  mask=so.to_object_mask(logits, logits=True, n=40))
    return arrays, dict(n=80, in_size=32, logits_size=16, mask_size=40)


def features():
    """DINOv2: last_hidden_state [1 + g * g, C] -> (g, g, C), CLS token first and dropped, patches row-major."""
    hidden = np.random.default_rng(6).standard_normal((1 + 3 * 3, 4)).astype(np.float32)
    return dict(hidden=hidden, features=so.to_features(hidden)), dict(grid=3, dims=4)


CASES = dict(preprocess=preprocess, edges=edges, mask_object=mask_object, features=features)
