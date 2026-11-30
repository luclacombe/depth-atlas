"""M4: print the inputs and outputs of every downloaded ONNX file (names, shapes, types).

usage: uv run python m4_inspect.py [name ...]
"""
import sys
from pathlib import Path

import onnxruntime as ort

ort.set_default_logger_severity(3)
MODELS = Path(__file__).resolve().parent.parent / "spikes/m4-models/models"

for d in sorted(MODELS.iterdir()):
    if sys.argv[1:] and d.name not in sys.argv[1:]:
        continue
    for f in sorted(d.rglob("*.onnx")):
        try:
            s = ort.InferenceSession(str(f), providers=["CPUExecutionProvider"])
        except Exception as e:  # noqa: BLE001
            print(d.name, f.name, "LOAD FAIL", str(e)[:200])
            continue
        print(f"{d.name}/{f.relative_to(d)}  {f.stat().st_size / 1e6:.1f} MB")
        for i in s.get_inputs():
            print("   in ", i.name, i.shape, i.type)
        for o in s.get_outputs():
            print("   out", o.name, o.shape, o.type)
