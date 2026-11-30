"""M4: check the browser outputs against onnxruntime CPU on the same input tensor and the same model file.

A WebGPU kernel bug (like M0's MODNet NHWC Conv) shows up here as a low r / IoU.
usage: uv run python m4_compare.py results/<group>.json [...]   (paths relative to spikes/m4-models)
Prints one line per config: Pearson r of the main output, max |diff| relative to its range, mask IoU at 0.5.
"""
import json
import sys

import numpy as np
import onnxruntime as ort

from m4_models import SPEC, to_mask
from m4_photos import OUT, SPIKE

ort.set_default_logger_severity(3)
PHOTO = "cat"
rows = []
for res in sys.argv[1:]:
    for r in json.load(open(SPIKE / res))["results"]:
        if "error" in r or not r.get("tag"):
            continue
        name, tag = r["model"], r["tag"]
        cfgs = {c["tag"]: c for g in (SPIKE / "configs").glob("*.json") for c in json.load(open(g)) if "tag" in c}
        c = cfgs.get(tag)
        if not c or "save" not in c:
            continue
        so = ort.SessionOptions()
        so.log_severity_level = 3
        sess = ort.InferenceSession(str(SPIKE / "models" / name / r["file"]), so, providers=["CPUExecutionProvider"])
        feeds = {}
        for f in c["feeds"]:
            if f.get("type") == "int64":
                feeds[f["name"]] = np.array(f["value"][0], np.int64)
            else:
                x = np.fromfile(OUT / f["file"].removeprefix("/out/"), np.float32).reshape(f["dims"])
                if sess.get_inputs()[0].type == "tensor(float16)":
                    x = x.astype(np.float16)
                feeds[f["name"]] = x
        cpu = dict(zip([o.name for o in sess.get_outputs()], sess.run(None, feeds)))
        main = SPEC[name].get("out") or next(iter(cpu))
        if main not in cpu:
            main = next(iter(cpu))
        p = OUT / f"{c['save']}.{main.replace('/', '_')}.f32"
        if not p.exists():
            continue
        b = np.fromfile(p, np.float32)
        a = cpu[main].astype(np.float32).ravel()
        rr = float(np.corrcoef(a, b)[0, 1])
        rel = float(np.abs(a - b).max() / (np.ptp(a) + 1e-12))
        iou = ""
        if SPEC[name]["kind"] == "mask":
            ma = to_mask({main: a.reshape(cpu[main].shape)}, name) > 0.5
            mb = to_mask({main: b.reshape(cpu[main].shape)}, name) > 0.5
            iou = f"{(ma & mb).sum() / max((ma | mb).sum(), 1):.4f}"
        line = f"{tag:40s} r {rr:.6f}  max|d|/range {rel:.2e}  IoU {iou}"
        rows.append(line)
        print(line, flush=True)
