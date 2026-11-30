"""M4: make BiRefNet runnable on onnxruntime-web WebGPU by narrowing wide Concat and Split nodes.

onnxruntime-web's WebGPU Concat binds one storage buffer per input. BiRefNet's patch reassembly concatenates
16, 64, 256 and 1024 tensors in one node, and Chrome on Metal allows 10 storage buffers per shader stage, so
the run fails ("numbers_storage_buffers_ <= limits_.maxStorageBuffersPerShaderStage"). The same holds for its
Split nodes with 16 and 32 outputs (the one that actually fails first). This rewrites every Concat with more than
K inputs into a tree of Concats with at most K inputs, and every Split with more than K outputs into one Slice per
output (split sizes come from Constant nodes). Same result, more small kernels.

usage: uv run --with onnx==1.19.1 python m4_split_concat.py <in.onnx> <out.onnx> [K=8]
"""
import sys

import numpy as np
import onnx
from onnx import helper, numpy_helper


def split(model: onnx.ModelProto, k: int = 8) -> int:
    g = model.graph
    new_nodes, count = [], 0
    for n in g.node:
        if n.op_type != "Concat" or len(n.input) <= k:
            new_nodes.append(n)
            continue
        count += 1
        axis = next(a.i for a in n.attribute if a.name == "axis")
        level, inputs = 0, list(n.input)
        while len(inputs) > k:
            nxt = []
            for i in range(0, len(inputs), k):
                chunk = inputs[i:i + k]
                if len(chunk) == 1:
                    nxt.append(chunk[0])
                    continue
                out = f"{n.output[0]}__split{level}_{i // k}"
                new_nodes.append(helper.make_node("Concat", chunk, [out], axis=axis, name=f"{n.name}__s{level}_{i // k}"))
                nxt.append(out)
            inputs, level = nxt, level + 1
        new_nodes.append(helper.make_node("Concat", inputs, list(n.output), axis=axis, name=n.name))
    del g.node[:]
    g.node.extend(new_nodes)
    return count


def split_splits(model: onnx.ModelProto, k: int = 8) -> int:
    g = model.graph
    consts = {n.output[0]: numpy_helper.to_array(n.attribute[0].t) for n in g.node if n.op_type == "Constant"}
    consts.update({i.name: numpy_helper.to_array(i) for i in g.initializer})
    new_nodes, count = [], 0
    for n in g.node:
        if n.op_type != "Split" or len(n.output) <= k or len(n.input) < 2 or n.input[1] not in consts:
            new_nodes.append(n)
            continue
        count += 1
        axis = next((a.i for a in n.attribute if a.name == "axis"), 0)
        sizes = consts[n.input[1]].astype(np.int64).ravel()
        start = 0
        ax = f"{n.name}__axes"
        g.initializer.append(numpy_helper.from_array(np.array([axis], np.int64), ax))
        for i, (out, sz) in enumerate(zip(n.output, sizes)):
            st, en = f"{n.name}__st{i}", f"{n.name}__en{i}"
            g.initializer.append(numpy_helper.from_array(np.array([start], np.int64), st))
            g.initializer.append(numpy_helper.from_array(np.array([start + sz], np.int64), en))
            new_nodes.append(helper.make_node("Slice", [n.input[0], st, en, ax], [out], name=f"{n.name}__slice{i}"))
            start += int(sz)
    del g.node[:]
    g.node.extend(new_nodes)
    return count


if __name__ == "__main__":
    src, dst = sys.argv[1], sys.argv[2]
    k = int(sys.argv[3]) if len(sys.argv) > 3 else 8
    m = onnx.load(src)
    print("split", split(m, k), "Concat nodes,", split_splits(m, k), "Split nodes")
    onnx.save(m, dst)
