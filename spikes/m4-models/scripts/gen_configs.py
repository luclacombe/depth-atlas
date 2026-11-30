"""Write the bench config lists (configs/<group>.json) for scripts/run.mjs.

Inputs are the tensors explore/m4_signals.py wrote to out/inputs/<model>_<size>/<photo>.f32, so the browser
runs on exactly what onnxruntime CPU ran on. Outputs are saved to out/browser/<tag>.<output>.f32.

usage: python3 scripts/gen_configs.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PHOTO = "cat"

# name: (input name, size, {dtype: file}, external data per dtype, ndim5, extra feeds)
M = {
    "modnet": ("input", 512, {"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}),
    "birefnet_lite": ("input_image", 1024, {"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx",
                                            # Concat split to <= 8 inputs (explore/m4_split_concat.py)
                                            "fp32split": "onnx/model_split.onnx", "fp16split": "onnx/model_fp16_split.onnx"}),
    "birefnet_lite512": ("input_image", 512, {"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}),
    "birefnet_lite1024w": ("input_image", 1024, {"fp16": "onnx/model_fp16.onnx"}),
    "birefnet": ("input_image", 1024, {"fp16": "onnx/model_fp16.onnx", "fp16split": "onnx/model_fp16_split.onnx"}),
    "ben2": ("pixel_values", 1024, {"fp16": "onnx/model_fp16.onnx"}),
    "ormbg": ("pixel_values", 1024, {"fp16": "onnx/model_fp16.onnx"}),
    "isnet": ("input", 1024, {"fp16": "onnx/model_fp16.onnx"}),
    "u2netp": ("input.1", 320, {"fp32": "onnx/model.onnx"}),
    "rmbg14": ("input", 1024, {"fp16": "onnx/model_fp16.onnx"}),
    "dav2s": ("pixel_values", 518, {"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}),
    "dav2b": ("pixel_values", 518, {"fp16": "onnx/model_fp16.onnx"}),
    "da3s": ("pixel_values", 504, {"fp32": "onnx/model.onnx"}),
    "dads": ("pixel_values", 518, {"fp32": "depth/model.onnx"}),
    "metric3ds": ("pixel_values", 518, {"fp32": "onnx/model.onnx"}),
    "moge2s": ("image", 518, {"fp32": "model.onnx"}),
    "dinov2s": ("pixel_values", 518, {"fp32": "onnx/model.onnx", "fp16": "onnx/model_fp16.onnx"}),
    "dinov3s": ("pixel_values", 512, {"fp32": "onnx/model.onnx"}),
    "teed": ("image", 1024, {"fp32": "teed.onnx"}),
}
DATA = {"da3s": "onnx/model.onnx_data", "dinov3s": "onnx/model.onnx_data"}
NCHW = {"modnet"}  # onnxruntime-web WebGPU NHWC Conv bug (M0)


def cfg(name, dtype, ep, runs, save=True, layout=None, size=None, big=False):
    inp, s, files = M[name]
    s = size or s
    dims = [1, 1, 3, s, s] if name == "da3s" else [1, 3, s, s]
    feeds = [{"name": inp, "file": f"/out/inputs/{name}_{s}/{PHOTO}.f32", "dims": dims}]
    if name == "moge2s":
        feeds.append({"name": "num_tokens", "type": "int64", "dims": [], "value": [1800]})
    tag = f"{name}_{dtype}_{ep}{'_' + layout if layout else ''}{'_big' if big else ''}_{s}"
    c = {"model": name, "file": files[dtype], "ep": ep, "feeds": feeds, "runs": runs, "tag": tag}
    if name in DATA:
        c["data"] = DATA[name]
    if layout or (ep == "webgpu" and name in NCHW):
        c["layout"] = layout or "NCHW"
    if big:
        c["bigLimits"] = True
    if save:
        c["save"] = f"browser/{PHOTO}/{tag}"
    return c


groups = {
    "masks_gpu": [cfg(n, d, "webgpu", 5) for n in ["modnet", "birefnet_lite", "birefnet", "ben2", "ormbg", "isnet",
                                                    "u2netp", "rmbg14"] for d in M[n][2] if "split" not in d],
    "masks_gpu_split": [cfg("birefnet_lite", "fp32split", "webgpu", 5), cfg("birefnet_lite", "fp16split", "webgpu", 5),
                        cfg("birefnet", "fp16split", "webgpu", 5)],
    "masks_gpu_community": [cfg("birefnet_lite512", "fp32", "webgpu", 5), cfg("birefnet_lite512", "fp16", "webgpu", 5),
                            cfg("birefnet_lite1024w", "fp16", "webgpu", 5)],
    "masks_gpu_big": [cfg(n, d, "webgpu", 5, big=True) for n, d in [("birefnet_lite", "fp32"), ("birefnet_lite", "fp16"),
                                                                    ("birefnet", "fp16"), ("ben2", "fp16")]]
    + [cfg("ben2", "fp16", "webgpu", 5, big=True, layout="NCHW"), cfg("metric3ds", "fp32", "webgpu", 3, layout="NCHW")],
    "masks_wasm": [cfg(n, d, "wasm", 2) for n, d in [("modnet", "fp16"), ("birefnet_lite", "fp16"),
                                                       ("birefnet_lite1024w", "fp16"),
                                                       ("birefnet_lite512", "fp16"), ("u2netp", "fp32"),
                                                       ("isnet", "fp16"), ("ben2", "fp16"), ("rmbg14", "fp16")]],
    "depth_gpu": [cfg(n, d, "webgpu", 5) for n in ["dav2s", "dav2b", "da3s", "dads", "metric3ds", "moge2s"]
                  for d in M[n][2]],
    "depth_wasm": [cfg(n, d, "wasm", 2) for n, d in [("dav2s", "fp16"), ("da3s", "fp32"), ("dads", "fp32"),
                                                       ("metric3ds", "fp32"), ("moge2s", "fp32")]],
    "edges": [cfg("teed", "fp32", "webgpu", 5), cfg("teed", "fp32", "wasm", 2)],
    "feats": [cfg(n, d, ep, 5 if ep == "webgpu" else 2) for n in ["dinov2s", "dinov3s"] for d in M[n][2]
              for ep in ("webgpu", "wasm")],
}
(ROOT / "configs").mkdir(exist_ok=True)
for g, cs in groups.items():
    (ROOT / "configs" / f"{g}.json").write_text(json.dumps(cs, indent=1) + "\n")
    print(g, len(cs))
