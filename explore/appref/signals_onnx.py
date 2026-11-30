"""The browser's signals pipeline (signals.md section 1, engine.md section 3), run on the exact ONNX files the
browser loads, one function per task, plus the fixture file format (app/fixtures/, the twin of core/fixtures.ts).

Models (revisions pinned; weights are fetched once into the Hugging Face cache):
- depth: Depth Anything V2 Small, onnx-community/depth-anything-v2-small: fp32 = onnx/model.onnx,
  q8 = onnx/model_quantized.onnx (transformers.js dtype 'q8'). Input pixel_values [B,3,H,W] (dynamic, H and W
  multiples of 14), output predicted_depth [B,H,W] (relative inverse depth, bigger = closer).
- mask-person: MODNet, Xenova/modnet: fp32 = onnx/model.onnx, q8 = onnx/model_quantized.onnx. Input `input`
  [B,3,H,W], output `output` [B,1,H,W] alpha 0..1. Preprocessor: shortest edge 512, multiple of 32, bilinear,
  mean/std 0.5.
- mask-object: BiRefNet_lite, two community exports (fp16 weights, float32 input and output): 1024 (WebGPU) takes
  `input_image` [1,3,1024,1024], 512 (WASM) [1,3,512,512]; `output_image` [1,1,S,S] is a logit for both.
- edges: TEED, Shaboomi/teed-onnx teed.onnx: `image` [1,3,H,W] BGR 0..255 minus the BGR mean, `edges` [1,1,H,W],
  already through a sigmoid (floor about 0.44, hence the p50..p99.5 stretch).
- features: DINOv2-small, onnx-community/dinov2-small (same file names as above): `pixel_values` as depth,
  `last_hidden_state` [1, 1 + 37 * 37, 384] at 518, CLS token first.
BiRefNet and TEED come from these pinned repos until the project's mirror exists (engine.md 7.1).
"""
from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import NamedTuple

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
TEED_REPO = "Shaboomi/teed-onnx"
TEED_REV = "21b62020eba372c54ef1d9c07f9a3eb8adc364ab"
TEED_FILE = "teed.onnx"
DINO_REPO = "onnx-community/dinov2-small"
DINO_REV = "8b1f705a3a7f6f062f6bdd21986c1583d3ef105d"


class ObjectVariant(NamedTuple):
    repo: str
    rev: str
    path: str
    logits: bool  # the output needs a sigmoid (checked on fixture c: 1024 gives -21..112, 512 gives -24..17)


# BiRefNet_lite exports by input size (engine.md 3.1, 7.1)
BIREFNET = {
    1024: ObjectVariant("jiabins0303/birefnet-lite-1024-webgpu", "1ad01cef0f4101a285c5a3e0bd7f15597d93403f",
                        "onnx/model_fp16.onnx", logits=True),
    512: ObjectVariant("studioludens/birefnet-lite-512", "962e67969ec6acec9c19fab76acee4f5e22e990c",
                       "onnx/model_fp16.onnx", logits=True),
}

# transformers.js dtype -> file (both repos use the same names)
FILES = {"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx", "q8": "onnx/model_quantized.onnx",
         "int8": "onnx/model_int8.onnx", "uint8": "onnx/model_uint8.onnx", "q4": "onnx/model_q4.onnx",
         "q4f16": "onnx/model_q4f16.onnx", "bnb4": "onnx/model_bnb4.onnx"}
IMAGENET_MEAN = np.array([0.485, 0.456, 0.406], np.float32)
IMAGENET_STD = np.array([0.229, 0.224, 0.225], np.float32)
TEED_BGR_MEAN = np.array([104.007, 116.669, 122.679], np.float32)
N = 1024
FEATURES_SHAPE = (37, 37, 384)  # DINOv2-small at 518: 37 x 37 patches of 14 px, 384 dims

_sessions: dict = {}


def session(repo: str, rev: str, path: str):
    """One onnxruntime CPU session per file, cached."""
    import onnxruntime as ort
    from huggingface_hub import hf_hub_download

    key = (repo, rev, path)
    if key not in _sessions:
        so = ort.SessionOptions()
        so.log_severity_level = 3
        _sessions[key] = ort.InferenceSession(hf_hub_download(repo, path, revision=rev), so,
                                              providers=["CPUExecutionProvider"])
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
    s = session(DA_REPO, DA_REV, FILES[dtype])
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
    s = session(MODNET_REPO, MODNET_REV, FILES[dtype])
    a = s.run(["output"], {"input": preprocess_mask(img)})[0][0, 0]
    return np.clip(up_bilinear(a, img.shape[0]), 0, 1)


# ---------------- mask-object ----------------
def preprocess_object(img, size):
    """Square crop -> size x size (Pillow bilinear, antialiased; the 1024 export takes the 1024 crop as is),
    ImageNet mean/std, NCHW float32."""
    im = Image.fromarray(_as_u8(img))
    if im.size != (size, size):
        im = im.resize((size, size), Image.BILINEAR)
    x = (np.asarray(im, np.float32) / 255 - IMAGENET_MEAN) / IMAGENET_STD
    return x.transpose(2, 0, 1)[None].astype(np.float32)


def to_object_mask(out, logits, n=N):
    """Model output [S, S] -> n x n mask: sigmoid if the export outputs logits, bilinear, clamp 0..1."""
    a = np.asarray(out, np.float32)
    if logits:
        a = 1 / (1 + np.exp(-a))
    return np.clip(up_bilinear(a, n), 0, 1)


def mask_object_1024(img, size=1024):
    v = BIREFNET[size]
    out = session(v.repo, v.rev, v.path).run(["output_image"], {"input_image": preprocess_object(img, size)})[0]
    return to_object_mask(out[0, 0], v.logits, img.shape[0])


# ---------------- edges ----------------
def preprocess_edges(img):
    """The crop as is (no resize), RGB -> BGR, 0..255 minus the BGR mean, NCHW float32."""
    x = np.asarray(_as_u8(img), np.float32)[..., ::-1] - TEED_BGR_MEAN
    return x.transpose(2, 0, 1)[None].astype(np.float32)


def stretch_edges(e):
    """(e - p50) / (p99.5 - p50) over the crop, clamped 0..1 (this export's floor is about 0.44, not 0)."""
    lo, hi = np.percentile(e, [50, 99.5])
    return np.clip((e - lo) / (hi - lo) if hi > lo else np.zeros_like(e), 0, 1).astype(np.float32)


def edges_1024(img):
    out = session(TEED_REPO, TEED_REV, TEED_FILE).run(["edges"], {"image": preprocess_edges(img)})[0]
    return stretch_edges(out[0, 0])


# ---------------- features ----------------
def to_features(hidden):
    """last_hidden_state [1 + g * g, C] -> (g, g, C) float32, CLS token (row 0) dropped, patches row-major."""
    tokens = np.asarray(hidden, np.float32)[1:]
    g = int(round(np.sqrt(tokens.shape[0])))
    return tokens.reshape(g, g, tokens.shape[1])


def features(img, dtype="fp32"):
    """Same preprocessing as depth (518, bicubic, ImageNet mean/std)."""
    s = session(DINO_REPO, DINO_REV, FILES[dtype])
    return to_features(s.run(["last_hidden_state"], {"pixel_values": preprocess_depth(img)})[0][0])


# ---------------- tasks ----------------
# The reference run per task (engine.md 3.1): fp32 where the model has it, onnxruntime CPU. `MODELS` is what a
# fixture's meta.json records for each output.
TASKS = {
    "depth": lambda img: depth_1024(img, "fp32"),
    "mask-person": lambda img: mask_1024(img, "fp32"),
    "mask-object": lambda img: mask_object_1024(img, 1024),
    "edges": edges_1024,
    "features": features,
}
MODELS = {
    "depth": f"{DA_REPO}@{DA_REV}:fp32 (onnxruntime CPU, 518, bicubic)",
    "mask-person": f"{MODNET_REPO}@{MODNET_REV}:fp32 (onnxruntime CPU, 512, bilinear)",
    "mask-object": f"{BIREFNET[1024].repo}@{BIREFNET[1024].rev}:fp16 (onnxruntime CPU, 1024, sigmoid)",
    "edges": f"{TEED_REPO}@{TEED_REV}:fp32 (onnxruntime CPU, 1024 BGR, stretch p50..p99.5)",
    "features": f"{DINO_REPO}@{DINO_REV}:fp32 (onnxruntime CPU, 518, bicubic, CLS dropped)",
}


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


# ---------------- fixtures on disk ----------------
# app/fixtures/<name>/ (app/fixtures/README.md): image.png plus one file per task output, read back exactly as
# core/fixtures.ts does. Encoding rounds (never floors), so a value survives the round trip to within half a step.
FIXTURES = Path(__file__).resolve().parents[2] / "app" / "fixtures"
OUTPUT_FILES = {"depth": "depth.u16", "mask-person": "mask.u8", "mask-object": "mask-object.u8",
                "edges": "edges.u8", "features": "features.f16"}


def encode_output(task, a) -> bytes:
    if task == "features":
        assert a.shape == FEATURES_SHAPE, a.shape
        return np.asarray(a, "<f2").tobytes()
    if task == "depth":
        return np.round(np.clip(a, 0, 1) * 65535).astype("<u2").tobytes()
    return np.round(np.clip(a, 0, 1) * 255).astype(np.uint8).tobytes()


def decode_output(task, buf: bytes) -> np.ndarray:
    """float32: depth / 65535, masks and edges / 255 (N x N); features (37, 37, 384)."""
    if task == "features":
        return np.frombuffer(buf, "<f2").astype(np.float32).reshape(FEATURES_SHAPE)
    # divide in float64, then store as float32: what the browser's Float32Array gets
    a = np.frombuffer(buf, "<u2") / 65535 if task == "depth" else np.frombuffer(buf, np.uint8) / 255
    n = int(round(np.sqrt(a.size)))
    return a.astype(np.float32).reshape(n, n)


def load_image(name) -> np.ndarray:
    return np.asarray(Image.open(FIXTURES / name / "image.png").convert("RGB"))


def load_meta(name) -> dict:
    return json.loads((FIXTURES / name / "meta.json").read_text())


def load_outputs(name) -> dict[str, np.ndarray]:
    """Every task output fixture `name` has (the tasks its meta.json lists under `models`), read-only: the export
    registry hands the same arrays to every look module."""
    out = {t: decode_output(t, (FIXTURES / name / OUTPUT_FILES[t]).read_bytes()) for t in load_meta(name)["models"]}
    for a in out.values():
        a.setflags(write=False)
    return out


def subject_mask(outputs: dict, subject: str) -> np.ndarray:
    """The mask a subject mode uses (engine.md 2.1): person MODNet, object BiRefNet, scene all ones."""
    if subject == "scene":
        return np.ones_like(outputs["depth"])
    return outputs[{"person": "mask-person", "object": "mask-object"}[subject]]
