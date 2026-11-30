"""Bisect MODNet on WebGPU: expose every float intermediate as a graph output and fingerprint it.

1) make: writes models/modnet_debug.onnx + results/modnet_debug_cpu.json (CPU fingerprints)
2) the browser runs debug.html against the same file and input, writes results/modnet_debug_<ep>.json
3) compare: prints the first node whose output diverges.

usage: uv run --project ../../explore --with onnx python debug/modnet_debug.py make|compare <ep>
"""
import json, sys
from pathlib import Path
import numpy as np

HERE = Path(__file__).resolve().parent.parent
SRC = HERE / "models/modnet/onnx/model.onnx"
DBG = HERE / "models/modnet_debug.onnx"
INP = HERE / "out/plain-lindgren/in_mask_512.f32"


def fp(x: np.ndarray) -> dict:
    x = x.astype(np.float64)
    return {"shape": list(x.shape), "mean": float(x.mean()), "absmean": float(np.abs(x).mean()), "std": float(x.std())}


def make():
    import onnx, onnxruntime as ort
    m = onnx.load(SRC)
    inferred = onnx.shape_inference.infer_shapes(m)
    types = {v.name: v.type.tensor_type.elem_type for v in list(inferred.graph.value_info) + list(inferred.graph.output)}
    have = {o.name for o in m.graph.output}
    order = []
    for n in m.graph.node:
        if n.op_type == "Constant":
            continue
        for o in n.output:
            if types.get(o) == onnx.TensorProto.FLOAT and o not in have:
                m.graph.output.append(onnx.helper.make_tensor_value_info(o, onnx.TensorProto.FLOAT, None))
                order.append({"name": o, "op": n.op_type, "node": n.name})
    onnx.save(m, DBG)
    s = ort.InferenceSession(str(DBG), providers=["CPUExecutionProvider"])
    x = np.fromfile(INP, np.float32).reshape(1, 3, 512, 512)
    names = [o.name for o in s.get_outputs()]
    outs = dict(zip(names, s.run(None, {"input": x})))
    for e in order:
        e |= fp(outs[e["name"]])
    (HERE / "results/modnet_debug_cpu.json").write_text(json.dumps(order, indent=0))
    print(len(order), "intermediates")


def compare(ep: str):
    cpu = json.loads((HERE / "results/modnet_debug_cpu.json").read_text())
    br = {e["name"]: e for e in json.loads((HERE / f"results/modnet_debug_{ep}.json").read_text())}
    shown = 0
    for e in cpu:
        b = br.get(e["name"])
        if not b:
            continue
        rel = abs(b["absmean"] - e["absmean"]) / (e["absmean"] + 1e-6) + abs(b["std"] - e["std"]) / (e["std"] + 1e-6)
        flag = rel > 1e-3
        if flag or shown < 3:
            print(f"{'DIVERGES' if flag else 'ok      '} {e['op']:22} {e['node']:28} rel {rel:.2e} cpu(absmean {e['absmean']:.4g}, std {e['std']:.4g}) {ep}(absmean {b['absmean']:.4g}, std {b['std']:.4g}) {e['shape']}")
            shown += 1
        if flag and shown > 8:
            break


if __name__ == "__main__":
    make() if sys.argv[1] == "make" else compare(sys.argv[2])
