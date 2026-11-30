"""The browser's signals pipeline (signals.md section 1), run on the exact ONNX files transformers.js loads.

Models (revisions pinned; weights are fetched once into the Hugging Face cache):
- Depth Anything V2 Small, onnx-community/depth-anything-v2-small: fp32 = onnx/model.onnx,
  q8 = onnx/model_quantized.onnx (transformers.js dtype 'q8'). Input pixel_values [B,3,H,W] (dynamic, H and W
  multiples of 14), output predicted_depth [B,H,W] (relative inverse depth, bigger = closer).
- MODNet, Xenova/modnet: fp32 = onnx/model.onnx, q8 = onnx/model_quantized.onnx. Input `input` [B,3,H,W],
  output `output` [B,1,H,W] alpha 0..1. Preprocessor: shortest edge 512, multiple of 32, bilinear, mean/std 0.5.
"""
from __future__ import annotations

import os
import time
from dataclasses import dataclass, field

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

DA_REPO = "onnx-community/depth-anything-v2-small"
DA_REV = "4472b7362082ad9968fee890ca0f1e5aca36b93d"
MODNET_REPO = "Xenova/modnet"
MODNET_REV = "fa2fa546052fba4c08921230a26cc69a333fca12"
# torch reference for the preprocessing check (same weights family, Apache-2.0)
DA_TORCH_REPO = "depth-anything/Depth-Anything-V2-Small-hf"
DA_TORCH_REV = "5426e4f0f36572d16453bbda7a8389317b1bef99"

# transformers.js dtype -> file (both repos use the same names)
FILES = {"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx", "q8": "onnx/model_quantized.onnx",
         "int8": "onnx/model_int8.onnx", "uint8": "onnx/model_uint8.onnx", "q4": "onnx/model_q4.onnx",
         "q4f16": "onnx/model_q4f16.onnx", "bnb4": "onnx/model_bnb4.onnx"}
IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], np.float32)
N = 1024

_sessions: dict = {}


def model_path(repo, rev, dtype):
    from huggingface_hub import hf_hub_download

    return hf_hub_download(repo, FILES[dtype], revision=rev)


def session(kind: str, dtype: str):
    import onnxruntime as ort

    key = (kind, dtype)
    if key not in _sessions:
        repo, rev = (DA_REPO, DA_REV) if kind == "depth" else (MODNET_REPO, MODNET_REV)
        so = ort.SessionOptions()
        so.log_severity_level = 3
        _sessions[key] = ort.InferenceSession(model_path(repo, rev, dtype), so, providers=["CPUExecutionProvider"])
    return _sessions[key]


def _as_u8(img):
    if img.dtype != np.uint8:
        img = (np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8)
    return img


# ---------------- depth ----------------
def preprocess_depth(img, size=518):
    """1024 crop -> size x size (bicubic), 0..1, ImageNet mean/std, NCHW float32."""
    im = Image.fromarray(_as_u8(img)).resize((size, size), Image.BICUBIC)
    x = (np.asarray(im, np.float32) / 255 - IMAGENET_MEAN) / IMAGENET_STD
    return x.transpose(2, 0, 1)[None].astype(np.float32)


def depth_raw(img, size=518, dtype="fp32"):
    """Float predicted_depth at size x size (never the uint8 visualisation)."""
    s = session("depth", dtype)
    return s.run(["predicted_depth"], {"pixel_values": preprocess_depth(img, size)})[0][0]


def up_bilinear(a, n=N):
    return cv2.resize(a.astype(np.float32), (n, n), interpolation=cv2.INTER_LINEAR)


def merge_two_scale(lo, hi, s=6):
    """Lab merge (extract2.depth_hd): align hi to lo by least squares (scale + offset), keep lo's low frequencies
    and hi's high frequencies."""
    A = np.stack([hi.ravel(), np.ones(hi.size)], 1)
    a, b = np.linalg.lstsq(A, lo.ravel(), rcond=None)[0]
    hi = a * hi + b
    return gaussian_filter(lo, s) + (hi - gaussian_filter(hi, s))


def normalise(d):
    """(d - p1) / (p99.5 - p1) over the crop, clamped 0..1."""
    lo, hi = np.percentile(d, [1, 99.5])
    return np.clip((d - lo) / (hi - lo) if hi > lo else np.zeros_like(d), 0, 1).astype(np.float32)


def depth_1024(img, dtype="fp32", two_scale=False, smooth=0.0):
    """smooth > 0: Gaussian sigma (px at 1024) applied before normalising; an experiment for the noisy q8 weights,
    not part of the spec recipe."""
    lo = up_bilinear(depth_raw(img, 518, dtype))
    if two_scale:
        hi = up_bilinear(depth_raw(img, 1036, dtype))
        lo = merge_two_scale(lo, hi)
    if smooth:
        lo = gaussian_filter(lo, smooth)
    return normalise(lo)


# ---------------- mask ----------------
def preprocess_mask(img, shortest=512, multiple=32):
    h, w = img.shape[:2]
    sc = shortest / min(h, w)
    nh, nw = (max(multiple, int(round(h * sc / multiple)) * multiple), max(multiple, int(round(w * sc / multiple)) * multiple))
    im = Image.fromarray(_as_u8(img)).resize((nw, nh), Image.BILINEAR)
    x = (np.asarray(im, np.float32) / 255 - 0.5) / 0.5
    return x.transpose(2, 0, 1)[None].astype(np.float32)


def mask_1024(img, dtype="fp32"):
    s = session("mask", dtype)
    a = s.run(["output"], {"input": preprocess_mask(img)})[0][0, 0]
    return np.clip(up_bilinear(a, img.shape[0]), 0, 1)


# ---------------- RawSignals ----------------
@dataclass
class Raw:
    image: np.ndarray  # N x N x 3 uint8
    depth: np.ndarray  # N x N float32 0..1
    mask: np.ndarray  # N x N float32 0..1
    meta: dict = field(default_factory=dict)


def compute(img, depth_dtype="fp32", mask_dtype="fp32", two_scale=False, smooth=0.0) -> Raw:
    img = _as_u8(img)
    t0 = time.perf_counter()
    d = depth_1024(img, depth_dtype, two_scale, smooth)
    t1 = time.perf_counter()
    m = mask_1024(img, mask_dtype)
    t2 = time.perf_counter()
    meta = dict(depthModel=f"{DA_REPO}@{DA_REV[:7]}:{depth_dtype}{'+1036' if two_scale else ''}{f'+blur{smooth}' if smooth else ''}",
                maskModel=f"{MODNET_REPO}@{MODNET_REV[:7]}:{mask_dtype}", backend="onnxruntime-cpu",
                ms=round((t2 - t0) * 1000), depth_ms=round((t1 - t0) * 1000), mask_ms=round((t2 - t1) * 1000))
    return Raw(img, d, m, meta)
