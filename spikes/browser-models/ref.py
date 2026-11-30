"""Python reference for the browser spike: same ONNX files, same 1024 crop, onnxruntime CPU.

Reads the crops the browser exported (out/<image>/crop1024.rgb), preprocesses them with Pillow
(the canonical HF Python path), runs the pinned ONNX models and compares every browser export:
  - preprocessing: browser input tensor vs Pillow tensor (max abs diff)
  - depth: Pearson r of the normalised 1024 depth (whole crop and inside the mask) vs Python fp32
  - mask: IoU at 0.5 vs Python fp32

usage: HF_HUB_DISABLE_XET=1 uv run --project ../../explore python ref.py
"""

import json
import sys
import time
from pathlib import Path

import numpy as np
import onnxruntime as ort
from huggingface_hub import hf_hub_download
from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = HERE / "out"
MODELS = {
    "depth": ("onnx-community/depth-anything-v2-small", "4472b7362082ad9968fee890ca0f1e5aca36b93d"),
    "mask": ("Xenova/modnet", "fa2fa546052fba4c08921230a26cc69a333fca12"),
}
ONNX_FILE = {"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx", "q8": "onnx/model_quantized.onnx"}
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


def model_path(kind: str, dtype: str) -> str:
    repo, rev = MODELS[kind]
    return hf_hub_download(repo, ONNX_FILE[dtype], revision=rev, local_dir=HERE / "models" / repo.split("/")[1])


_sessions: dict = {}


def session(kind: str, dtype: str) -> ort.InferenceSession:
    key = (kind, dtype)
    if key not in _sessions:
        _sessions[key] = ort.InferenceSession(model_path(kind, dtype), providers=["CPUExecutionProvider"])
    return _sessions[key]


def preprocess(kind: str, crop: np.ndarray, size: int) -> np.ndarray:
    im = Image.fromarray(crop)
    if kind == "depth":
        x = np.asarray(im.resize((size, size), Image.Resampling.BICUBIC), np.float32) / 255.0
        x = (x - MEAN) / STD
    else:  # MODNet: shortest edge 512, bilinear, mean/std 0.5
        x = np.asarray(im.resize((512, 512), Image.Resampling.BILINEAR), np.float32) / 255.0
        x = (x - 0.5) / 0.5
    return np.ascontiguousarray(x.transpose(2, 0, 1)[None]).astype(np.float32)


def bilinear(src: np.ndarray, out_h: int, out_w: int) -> np.ndarray:
    """Half-pixel-centre bilinear, no antialias. Identical formula to imageops.ts `bilinear`."""
    h, w = src.shape
    fy = np.clip((np.arange(out_h) + 0.5) * h / out_h - 0.5, 0, h - 1)
    fx = np.clip((np.arange(out_w) + 0.5) * w / out_w - 0.5, 0, w - 1)
    y0 = np.floor(fy).astype(int); y1 = np.minimum(y0 + 1, h - 1); ty = (fy - y0)[:, None]
    x0 = np.floor(fx).astype(int); x1 = np.minimum(x0 + 1, w - 1); tx = (fx - x0)[None, :]
    s = src.astype(np.float64)
    a = s[y0][:, x0] * (1 - tx) + s[y0][:, x1] * tx
    b = s[y1][:, x0] * (1 - tx) + s[y1][:, x1] * tx
    return (a * (1 - ty) + b * ty).astype(np.float32)


def normalise(d: np.ndarray) -> np.ndarray:
    p1, p995 = np.percentile(d, [1, 99.5])
    return np.clip((d - p1) / ((p995 - p1) or 1), 0, 1)  # same as imageops.ts (span 0 -> 1)


def run(kind: str, dtype: str, crop: np.ndarray, size: int):
    x = preprocess(kind, crop, size)
    s = session(kind, dtype)
    t0 = time.perf_counter()
    y = s.run(None, {s.get_inputs()[0].name: x})[0]
    ms = (time.perf_counter() - t0) * 1000
    raw = y.reshape(y.shape[-2], y.shape[-1])
    up = bilinear(raw, 1024, 1024)
    final = normalise(up) if kind == "depth" else np.clip(up, 0, 1)
    return x, raw, final, ms


def pearson(a: np.ndarray, b: np.ndarray, m: np.ndarray | None = None) -> float:
    a = a.ravel().astype(np.float64); b = b.ravel().astype(np.float64)
    if m is not None:
        a, b = a[m.ravel()], b[m.ravel()]
    return float(np.corrcoef(a, b)[0, 1])


def iou(a: np.ndarray, b: np.ndarray) -> float:
    a = a >= 0.5; b = b >= 0.5
    return float((a & b).sum() / max((a | b).sum(), 1))


def main() -> int:
    rows, prep, timing = [], [], []
    stems = sorted(p.name for p in OUT.iterdir() if (p / "crop1024.rgb").exists())
    if not stems:
        print("no out/*/crop1024.rgb; run the browser matrix first"); return 1
    for stem in stems:
        d = OUT / stem
        crop = np.fromfile(d / "crop1024.rgb", np.uint8).reshape(1024, 1024, 3)
        Image.fromarray(crop).save(d / "crop1024.png")
        _, _, mask_ref, _ = run("mask", "fp32", crop, 512)
        fg = mask_ref >= 0.5
        refs = {}
        for kind, sizes in (("depth", (518, 1036)), ("mask", (512,))):
            for size in sizes:
                for dtype in ("fp32", "fp16", "q8"):
                    x, raw, final, ms = run(kind, dtype, crop, size)
                    refs[(kind, size, dtype)] = (raw, final)
                    if stem == stems[0]:
                        timing.append({"kind": kind, "size": size, "dtype": dtype, "cpu_ms": round(ms)})
                    if dtype == "fp32":
                        np.save(d / f"ref_{kind}_{size}.npy", final)
                        bx = d / f"in_{kind}_{size}.f32"
                        if bx.exists():
                            b = np.fromfile(bx, np.float32).reshape(x.shape)
                            prep.append({"image": stem, "kind": kind, "size": size,
                                         "max_abs_diff": float(np.abs(b - x).max()),
                                         "frac_diff_gt_1e-4": float((np.abs(b - x) > 1e-4).mean())})
                    if dtype != "fp32":  # python CPU fp16/q8 vs python fp32: how much is the weights' own error
                        r32 = refs[(kind, size, "fp32")][1]
                        rows.append({"image": stem, "kind": kind, "size": size, "src": f"python-cpu {dtype}",
                                     **({"r": pearson(final, r32), "r_fg": pearson(final, r32, fg)} if kind == "depth"
                                        else {"iou": iou(final, r32)})})
        for f in sorted(d.glob("*_raw.f32")):
            tag = f.name[: -len("_raw.f32")]  # depth_webgpu_fp16_518
            kind, device, dtype, size = tag.split("_"); size = int(size)
            ref_raw, ref_final = refs[(kind, size, "fp32")]
            braw = np.fromfile(f, np.float32).reshape(ref_raw.shape)
            row = {"image": stem, "kind": kind, "size": size, "src": f"browser {device} {dtype}",
                   "raw_r": pearson(braw, ref_raw),
                   "raw_max_rel": float(np.abs(braw - ref_raw).max() / np.abs(ref_raw).max())}
            if kind == "depth":
                b = np.fromfile(d / f"{tag}.u16", np.uint16).reshape(1024, 1024) / 65535.0
                row |= {"r": pearson(b, ref_final), "r_fg": pearson(b, ref_final, fg),
                        "max_abs": float(np.abs(b - ref_final).max())}
            else:
                b = np.fromfile(d / f"{tag}.u8", np.uint8).reshape(1024, 1024) / 255.0
                row |= {"iou": iou(b, ref_final), "max_abs": float(np.abs(b - ref_final).max())}
            rows.append(row)

    res = {"onnxruntime": ort.__version__, "preprocessing": prep, "compare": rows, "python_cpu_timing": timing}
    (HERE / "results").mkdir(exist_ok=True)
    (HERE / "results" / "ref.json").write_text(json.dumps(res, indent=1))

    print("## preprocessing (browser tensor vs Pillow)")
    for p in prep:
        print(f"{p['image']:22} {p['kind']:5} {p['size']:5} max|diff| {p['max_abs_diff']:.2e}  >1e-4: {p['frac_diff_gt_1e-4']:.2%}")
    print("\n## vs python CPU fp32")
    for r in rows:
        k = (f"r {r['r']:.5f}  r_fg {r['r_fg']:.5f}" if r["kind"] == "depth" else f"IoU {r['iou']:.5f}")
        extra = f"  raw_r {r['raw_r']:.6f}  max_abs {r['max_abs']:.4f}" if "raw_r" in r else ""
        print(f"{r['image']:22} {r['kind']:5} {r['size']:5} {r['src']:22} {k}{extra}")
    print("\n## python CPU timing (onnxruntime", ort.__version__, ")")
    for t in timing:
        print(t)
    # Gates. 1) preprocessing: at most one 8-bit level (1/255/min(std) = 0.0175) on a tiny share of values.
    # 2) the task's check: browser WASM fp32 depth r >= 0.999 and mask IoU >= 0.99, plus raw tensors within 1e-3.
    # 3) every browser row: flag anything below r 0.999 / IoU 0.99 (r alone misses local error: see render_q8.py).
    pre_fail = [p for p in prep if p["max_abs_diff"] > 0.018 or p["frac_diff_gt_1e-4"] > 1e-3]
    fails = [r for r in rows if r["src"] == "browser wasm fp32" and
             ((r["kind"] == "depth" and r["r"] < 0.999) or (r["kind"] == "mask" and r["iou"] < 0.99) or r["raw_max_rel"] > 1e-3)]
    flagged = sorted({f"{r['src']} {r['kind']} {r['size']}" for r in rows if r["src"].startswith("browser") and
                      ((r["kind"] == "depth" and r["r"] < 0.999) or (r["kind"] == "mask" and r["iou"] < 0.99))})
    print("\nCHECK preprocessing (max diff <= 0.018 on <= 0.1 % of values):", "FAIL" if pre_fail else "PASS")
    print("CHECK browser wasm fp32 (depth r >= 0.999, mask IoU >= 0.99, raw max rel <= 1e-3):", "FAIL" if fails else "PASS")
    print("FLAGGED browser rows below r 0.999 / IoU 0.99:", flagged or "none")
    return 1 if (fails or pre_fail) else 0


if __name__ == "__main__":
    sys.exit(main())
