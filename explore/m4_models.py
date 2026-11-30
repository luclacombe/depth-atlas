"""M4: the candidate models, their preprocessing and postprocessing, run on onnxruntime CPU on the exact files the
browser bench loads (spikes/m4-models/models/, pinned in spikes/m4-models/models.json).

Every model takes a 1024 x 1024 uint8 crop and returns 1024-size signals:
  mask  -> (1024, 1024) float32 0..1
  depth -> dict(depth=(1024,1024) relative inverse depth normalised p1..p99.5, normals=(1024,1024,3) or None)
  feats -> (g, g, C) patch features
The input tensor each model sees is also written to out/inputs/<model>/<photo>.f32 so the browser bench runs on
identical numbers.
"""
from __future__ import annotations

import time
from pathlib import Path

import cv2
import numpy as np
import onnxruntime as ort
from PIL import Image

from m4_photos import OUT, SPIKE, N

ort.set_default_logger_severity(3)
MODELS = SPIKE / "models"
IMNET = (np.array([0.485, 0.456, 0.406], np.float32), np.array([0.229, 0.224, 0.225], np.float32))
HALF = (np.array([0.5] * 3, np.float32), np.array([0.5] * 3, np.float32))
CENTRE = (np.array([0.5] * 3, np.float32), np.array([1.0] * 3, np.float32))  # (x - 0.5) / 1: ISNet, RMBG-1.4
NONE = (np.zeros(3, np.float32), np.ones(3, np.float32))
RAW255 = (np.zeros(3, np.float32), np.full(3, 1 / 255, np.float32))  # 0..255 pixels: Metric3D normalises inside

# name: kind, files per dtype, input size (square), resample, (mean, std), input name, output used
SPEC: dict[str, dict] = {
    # ---- subject masks ----
    "modnet": dict(kind="mask", files={"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}, size=512,
                   resample=Image.BILINEAR, norm=HALF, inp="input", out="output", act="none"),
    "birefnet_lite": dict(kind="mask", files={"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}, size=1024,
                          resample=Image.BILINEAR, norm=IMNET, inp="input_image", out="output_image", act="sigmoid"),
    "birefnet_lite512": dict(kind="mask", files={"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}, size=512,
                             resample=Image.BILINEAR, norm=IMNET, inp=None, out=None, act="auto"),
    "birefnet_lite1024w": dict(kind="mask", files={"fp16": "onnx/model_fp16.onnx"}, size=1024, resample=Image.BILINEAR,
                               norm=IMNET, inp=None, out=None, act="auto"),
    "birefnet": dict(kind="mask", files={"fp16": "onnx/model_fp16.onnx"}, size=1024, resample=Image.BILINEAR,
                     norm=IMNET, inp="input_image", out="output_image", act="sigmoid"),
    "ben2": dict(kind="mask", files={"fp16": "onnx/model_fp16.onnx"}, size=1024, resample=Image.BILINEAR, norm=IMNET,
                 inp="pixel_values", out="alphas", act="none"),
    "ormbg": dict(kind="mask", files={"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}, size=1024,
                  resample=Image.BILINEAR, norm=NONE, inp=None, out=None, act="none"),
    "isnet": dict(kind="mask", files={"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}, size=1024,
                  resample=Image.BILINEAR, norm=CENTRE, inp=None, out=None, act="none"),
    "u2netp": dict(kind="mask", files={"fp32": "onnx/model.onnx"}, size=320, resample=Image.BILINEAR, norm=IMNET,
                   inp=None, out=None, act="minmax"),
    "rmbg14": dict(kind="mask", files={"fp16": "onnx/model_fp16.onnx"}, size=1024, resample=Image.BILINEAR,
                   norm=CENTRE, inp=None, out=None, act="minmax"),
    # ---- depth (and normals) ----
    "dav2s": dict(kind="depth", files={"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}, size=518,
                  resample=Image.BICUBIC, norm=IMNET, inp="pixel_values", out="predicted_depth"),
    "dav2b": dict(kind="depth", files={"fp16": "onnx/model_fp16.onnx"}, size=518, resample=Image.BICUBIC, norm=IMNET,
                  inp="pixel_values", out="predicted_depth"),
    "da3s": dict(kind="depth", files={"fp32": "onnx/model.onnx"}, data={"fp32": "onnx/model.onnx_data"}, size=504,
                 resample=Image.BICUBIC, norm=IMNET, inp=None, out=None, ndim5=True),
    "dads": dict(kind="depth", files={"fp32": "depth/model.onnx"}, size=518, resample=Image.BICUBIC, norm=IMNET,
                 inp=None, out=None),
    "metric3ds": dict(kind="depth", files={"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}, size=518,
                      resample=Image.BICUBIC, norm=RAW255, inp=None, out=None),
    "moge2s": dict(kind="depth", files={"fp32": "model.onnx"}, size=518, resample=Image.BICUBIC, norm=NONE,
                   inp=None, out=None),
    # ---- edges ----
    "teed": dict(kind="edges", files={"fp32": "teed.onnx"}, size=1024, resample=Image.BILINEAR, norm=NONE, inp="image",
                 out="edges", bgr255=(104.007, 116.669, 122.679)),
    # ---- features ----
    "dinov2s": dict(kind="feats", files={"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}, size=518,
                    resample=Image.BICUBIC, norm=IMNET, inp="pixel_values", out="last_hidden_state", patch=14, skip=1),
    "dinov3s": dict(kind="feats", files={"fp32": "onnx/model.onnx"}, data={"fp32": "onnx/model.onnx_data"}, size=512,
                    resample=Image.BILINEAR, norm=IMNET, inp="pixel_values", out="last_hidden_state", patch=16,
                    skip=5),
}

_sess: dict = {}


def session(name: str, dtype: str) -> ort.InferenceSession:
    key = (name, dtype)
    if key not in _sess:
        so = ort.SessionOptions()
        so.log_severity_level = 3
        _sess[key] = ort.InferenceSession(str(MODELS / name / SPEC[name]["files"][dtype]), so,
                                          providers=["CPUExecutionProvider"])
    return _sess[key]


def preprocess(img: np.ndarray, name: str, size: int | None = None) -> np.ndarray:
    sp = SPEC[name]
    s = size or sp["size"]
    im = Image.fromarray(img).resize((s, s), sp["resample"])
    if "bgr255" in sp:  # TEED: BGR, 0..255, mean subtracted
        x = np.asarray(im, np.float32)[..., ::-1] - np.array(sp["bgr255"], np.float32)
    else:
        mean, std = sp["norm"]
        x = (np.asarray(im, np.float32) / 255 - mean) / std
    x = x.transpose(2, 0, 1)[None].astype(np.float32)
    return x[None] if sp.get("ndim5") else x  # DA3 takes (batch, views, 3, H, W)


def extra_feeds(name: str, sess: ort.InferenceSession) -> dict:
    """Inputs besides the image (MoGe-2 takes a token budget)."""
    feeds = {}
    for i in sess.get_inputs()[1:]:
        if "num_tokens" in i.name:
            feeds[i.name] = np.array(1800, np.int64)
    return feeds


def run(img: np.ndarray, name: str, dtype: str, photo: str | None = None, size: int | None = None):
    """Run on CPU. Returns (outputs dict, ms). Writes the input tensor for the browser if photo is given."""
    sess = session(name, dtype)
    x = preprocess(img, name, size)
    inp = SPEC[name]["inp"] or sess.get_inputs()[0].name
    if photo:
        p = OUT / "inputs" / f"{name}_{x.shape[-1]}" / f"{photo}.f32"
        p.parent.mkdir(parents=True, exist_ok=True)
        x.tofile(p)
    feeds = {inp: x, **extra_feeds(name, sess)}
    t = time.perf_counter()
    outs = sess.run(None, feeds)
    ms = (time.perf_counter() - t) * 1000
    return {o.name: v for o, v in zip(sess.get_outputs(), outs)}, ms


def up(a: np.ndarray, n: int = N) -> np.ndarray:
    return cv2.resize(a.astype(np.float32), (n, n), interpolation=cv2.INTER_LINEAR)


def to_mask(outs: dict, name: str) -> np.ndarray:
    sp = SPEC[name]
    a = outs[sp["out"]] if sp["out"] else next(iter(outs.values()))
    a = np.squeeze(a).astype(np.float32)
    if a.ndim == 3:
        a = a[0]
    if sp["act"] == "sigmoid":
        a = 1 / (1 + np.exp(-a))
    elif sp["act"] == "auto" and (a.min() < 0 or a.max() > 1):
        a = 1 / (1 + np.exp(-a))
    elif sp["act"] == "minmax":
        a = (a - a.min()) / (a.max() - a.min() + 1e-8)
    return np.clip(up(a), 0, 1)


def normalise(d: np.ndarray) -> np.ndarray:
    lo, hi = np.percentile(d, [1, 99.5])
    return np.clip((d - lo) / (hi - lo) if hi > lo else np.zeros_like(d), 0, 1).astype(np.float32)
