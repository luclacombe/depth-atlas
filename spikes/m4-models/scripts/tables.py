"""Summarise results/*.json (browser) and results/cpu_times.jsonl into results/tables.md."""
import json
from collections import defaultdict
from pathlib import Path
from statistics import median

ROOT = Path(__file__).resolve().parent.parent
R = ROOT / "results"
models = json.loads((ROOT / "models.json").read_text())
size = {}
for name in models:
    for f in (ROOT / "models" / name).rglob("*.onnx*"):
        size[(name, str(f.relative_to(ROOT / "models" / name)))] = f.stat().st_size / 1e6

lines = ["| model | file | backend | download MB | session create ms | first run ms | warm ms | note |", "|---|---|---|---|---|---|---|---|"]
for g in ["masks_gpu", "masks_gpu_big", "masks_gpu_split", "masks_gpu_community", "edges", "depth_gpu", "feats", "masks_wasm", "depth_wasm"]:
    p = R / f"{g}.json"
    if not p.exists():
        continue
    for r in json.loads(p.read_text())["results"]:
        mb = size.get((r["model"], r["file"]), 0)
        data = [v for (n, f), v in size.items() if n == r["model"] and f.endswith("_data")]
        mb += sum(data) if data and r["file"].endswith("model.onnx") else 0
        be = r["ep"] + (" NCHW" if r.get("layout") == "NCHW" else "") + (" big limits" if "_big_" in (r.get("tag") or "") else "")
        if "error" in r:
            msg = r["error"].split("ERROR_MESSAGE:")[-1].strip()[:90].replace("|", "/")
            lines.append(f"| {r['model']} | {r['file']} | {be} | {mb:.0f} | | | | fails: {msg} |")
        else:
            lines.append(f"| {r['model']} | {r['file']} | {be} | {mb:.0f} | {r['createMs']} | {r['firstMs']} | {r['warmMs']} | |")

cpu = defaultdict(list)
for l in (R / "cpu_times.jsonl").read_text().splitlines():
    d = json.loads(l)
    cpu[(d["model"], d["dtype"], d.get("size"))].append(d["cpu_ms"])
lines += ["", "| model | dtype | input | onnxruntime CPU median ms (6 photos) |", "|---|---|---|---|"]
for (m, dt, s), v in cpu.items():
    lines.append(f"| {m} | {dt} | {s or 'default'} | {median(v):.0f} |")
(R / "tables.md").write_text("\n".join(lines) + "\n")
print("\n".join(lines))
