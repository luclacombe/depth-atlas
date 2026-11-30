"""Unit-test vectors for the app, from the Python reference (explore/appref).

    uv run --project explore python tools/export_test_vectors.py

Derive step (appref/derive.py) -> app/src/render/testdata/derive/; signals preprocessing (appref/signals_onnx.py)
-> app/src/signals/testdata/. Each case is <case>.json (manifest) + <case>.f32 (float32 little-endian arrays,
concatenated in manifest order). Synthetic 64 x 64 derive cases cover the formulas and both fallbacks; `fixture_a`
holds the fields of fixture a (1024, from the quantised fixture files, float32 like the textures) at 4096 seeded
pixels. Run tools/export_fixtures.py first (fixture_a reads app/fixtures/a).
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "explore"))
from appref import signals_onnx as so  # noqa: E402
from appref.derive import derive  # noqa: E402

OUT = ROOT / "app" / "src" / "render" / "testdata" / "derive"
OUT_SIGNALS = ROOT / "app" / "src" / "signals" / "testdata"
FIELDS = ["ds", "eq", "m15", "m08", "detail", "eqBg", "detBg", "lumBg", "nx", "ny", "nz", "mask", "lum"]


def field_arrays(f):
    a = dict(ds=f.ds, eq=f.eq, m15=f.m15, m08=f.m08, detail=f.detail, eqBg=f.eqBg, detBg=f.detBg, lumBg=f.lumBg,
             nx=f.normal[..., 0], ny=f.normal[..., 1], nz=f.normal[..., 2], mask=f.mask, lum=f.lum)
    return {k: np.asarray(v, np.float32) for k, v in a.items()}


def write_case(name, arrays: dict, extra: dict, out=OUT):
    out.mkdir(parents=True, exist_ok=True)
    order, chunks = [], []
    for k, v in arrays.items():
        v = np.ascontiguousarray(v, dtype="<f4").ravel()
        order.append(dict(name=k, length=int(v.size)))
        chunks.append(v)
    (out / f"{name}.f32").write_bytes(b"".join(c.tobytes() for c in chunks))
    (out / f"{name}.json").write_text(json.dumps(dict(case=name, arrays=order, **extra), indent=1) + "\n")
    print(name, sum(o["length"] for o in order) * 4, "bytes")


def synthetic(n=64, seed=0):
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:n, 0:n].astype(np.float64)
    r = np.hypot(x - n / 2, y - n * 0.45)
    depth = 0.3 * gaussian_filter(rng.random((n, n)), 2) + 0.6 * np.exp(-(r / (0.3 * n)) ** 2)
    depth = ((depth - depth.min()) / (depth.max() - depth.min())).astype(np.float32)
    mask = np.clip((0.35 * n - r) / 2 + 0.5, 0, 1).astype(np.float32)  # disc with a 2 px soft edge
    img = (np.dstack([x / n, 0.5 + 0.5 * np.sin(y / 5), gaussian_filter(rng.random((n, n)), 1.5)]) * 255)
    return np.clip(img, 0, 255).astype(np.uint8), depth, mask


def case(name, img, depth, mask):
    f = derive(img, depth, mask).as_float32()
    arrays = dict(image=img.astype(np.float32), depth=depth, maskIn=mask, **field_arrays(f))
    write_case(name, arrays, dict(n=int(depth.shape[0]), subject_fallback=f.subject_fallback,
                                  background_fallback=f.background_fallback))


def blur_case():
    """scipy.ndimage.gaussian_filter on a delta and a step (float64 and float32 input), n = 32: radius
    int(4s + 0.5) and reflect borders, incl. sigma 10 whose radius 40 exceeds n (multiple reflections)."""
    n = 32
    delta = np.zeros((n, n))
    delta[5, 20] = 1
    step = np.zeros((n, n))
    step[:, :11] = 1
    step[:3, :] += 0.5
    arrays = dict(delta=delta, step=step)
    for s in (0.8, 1.5, 6, 10):
        arrays[f"delta_{s}"] = gaussian_filter(delta, s)
        arrays[f"step_{s}"] = gaussian_filter(step, s)
        arrays[f"step32_{s}"] = gaussian_filter(step.astype(np.float32), s)
    write_case("blur", arrays, dict(n=n, sigmas=[0.8, 1.5, 6, 10]))


def signals_case():
    """Preprocessing (Pillow bicubic / bilinear, mean/std, NCHW), cv2 bilinear upsampling and depth normalisation
    on a small non-square image."""
    import cv2

    rng = np.random.default_rng(3)
    h, w = 80, 96
    y, x = np.mgrid[0:h, 0:w].astype(np.float64)
    img = np.dstack([x / w, 0.5 + 0.5 * np.sin(y / 4), gaussian_filter(rng.random((h, w)), 1.0) * 1.6])
    img = np.clip(img * 255, 0, 255).astype(np.uint8)
    img[10:14, 50:60] = [255, 0, 128]  # hard edges exercise the filters' negative lobes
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
    write_case("preprocess", arrays, dict(h=h, w=w, mask_dims=[1, 3, 40, 48]), out=OUT_SIGNALS)


def main():
    signals_case()
    blur_case()
    img, depth, mask = synthetic()
    case("basic", img, depth, mask)
    small = np.zeros_like(mask)
    small[2:5, 2:5] = 1  # 9 px < 1%: subject fallback
    case("nosubject", img, depth, small)
    case("nobackground", img, depth, np.ones_like(mask))
    case("flat", np.full_like(img, 128), np.full_like(depth, 0.4), mask)

    fx = ROOT / "app" / "fixtures" / "a"
    im = np.asarray(Image.open(fx / "image.png").convert("RGB"))
    d = (np.fromfile(fx / "depth.u16", "<u2").reshape(1024, 1024) / 65535).astype(np.float32)
    m = (np.fromfile(fx / "mask.u8", np.uint8).reshape(1024, 1024) / 255).astype(np.float32)
    f = derive(im, d, m).as_float32()
    idx = np.sort(np.random.default_rng(42).choice(1024 * 1024, 4096, replace=False))
    arrays = dict(index=idx.astype(np.float32), **{k: v.ravel()[idx] for k, v in field_arrays(f).items()})
    write_case("fixture_a", arrays, dict(n=1024, fixture="a", subject_fallback=f.subject_fallback,
                                         background_fallback=f.background_fallback))


if __name__ == "__main__":
    main()
