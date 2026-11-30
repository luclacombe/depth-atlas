"""Minimal repro: one 3x3 Conv (pad 1) on [1, Cin, 128, 128] -> 64 channels, random weights.
make: writes models/conv_<cin>.onnx, models/conv_in_<cin>.f32 and the CPU output stats.
usage: uv run --project ../../explore --with onnx python debug/conv_repro.py make|compare"""
import json, sys
from pathlib import Path
import numpy as np
HERE = Path(__file__).resolve().parent.parent
CINS = [96, 99, 100, 3, 35]

def make():
    import onnx, onnxruntime as ort
    from onnx import helper as h, TensorProto as T, numpy_helper as nh
    rng = np.random.default_rng(0); res = {}
    for cin in CINS:
        w = rng.standard_normal((64, cin, 3, 3)).astype(np.float32) * 0.1
        b = rng.standard_normal(64).astype(np.float32)
        g = h.make_graph([h.make_node("Conv", ["x", "w", "b"], ["y"], kernel_shape=[3, 3], pads=[1, 1, 1, 1])], "c",
                         [h.make_tensor_value_info("x", T.FLOAT, [1, cin, 128, 128])], [h.make_tensor_value_info("y", T.FLOAT, None)],
                         [nh.from_array(w, "w"), nh.from_array(b, "b")])
        m = h.make_model(g, opset_imports=[h.make_opsetid("", 11)]); m.ir_version = 7
        onnx.save(m, HERE / f"models/conv_{cin}.onnx")
        x = rng.standard_normal((1, cin, 128, 128)).astype(np.float32); x.tofile(HERE / f"models/conv_in_{cin}.f32")
        y = ort.InferenceSession(str(HERE / f"models/conv_{cin}.onnx"), providers=["CPUExecutionProvider"]).run(None, {"x": x})[0]
        y.tofile(HERE / f"models/conv_out_{cin}.f32")

def compare():
    for tag in ("webgpu", "webgpu_nchw"):
        for cin in CINS:
            ref = np.fromfile(HERE / f"models/conv_out_{cin}.f32", np.float32)
            got = np.fromfile(HERE / f"out/_conv/{tag}_{cin}.f32", np.float32)
            print(f"{tag:12} Cin {cin:3}: max|diff| {np.abs(ref - got).max():.2e}")

make() if sys.argv[1] == "make" else compare()
