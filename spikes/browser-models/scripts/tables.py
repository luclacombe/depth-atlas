"""Summarise results/{full,nchw,coi,csp}.json and results/ref.json into markdown tables (stdout)."""
import json
from pathlib import Path
R = Path(__file__).resolve().parent.parent / "results"

def mb(b): return f"{b / 2**20:.1f}"

print("| model | backend | dtype | size | download (MB, wire) | cold load incl. download (s) | cached load (ms) | first inference (ms) | warm median (ms) | peak GPU-process footprint (MB) | peak renderer footprint (MB) |")
print("|---|---|---|---|---|---|---|---|---|---|---|")
for f, note in (("full", ""), ("nchw", ""), ("wasmfp16", ""), ("coi", " (COI, 4 threads)")):
    p = R / f"{f}.json"
    if not p.exists(): continue
    for r in json.loads(p.read_text())["runs"]:
        c, cfg = r.get("cold") or {}, r["cfg"]
        hf = sum(q.get("bodyBytes") or 0 for q in r["requests"] if (q.get("host", "") == "huggingface.co" or q.get("host", "").endswith(".hf.co")) and q.get("status") == 200)
        ort = sum(q.get("bodyBytes") or 0 for q in r["requests"] if "/ort/" in q["url"] and q.get("status") == 200)
        backend = cfg["device"] + ("-NCHW" if cfg.get("layout") else "") + note
        cached = (r.get("cached") or {}).get("loadMs")
        for t in c.get("timings", []):
            mem = r.get("memoryPeak", {})
            print(f"| {cfg['kind']} | {backend} | {cfg['dtype']} | {t['size']} | {mb(hf)} (+{mb(ort)} ORT wasm) | {c.get('loadMs', 0) / 1000:.1f} | {cached} | "
                  f"{t.get('firstMs', 'ERR')} | {t.get('warmMedianMs', t.get('error', '')[:60])} | {mem.get('gpuFootprintMB')} | {mem.get('rendererFootprintMB')} |")

ref = json.loads((R / "ref.json").read_text())
print("\n| source | model | size | plain-lindgren | outdoor-fishmonger | glasses-hammock |")
print("|---|---|---|---|---|---|")
rows = {}
for r in ref["compare"]:
    key = (r["src"], r["kind"], r["size"])
    v = f"r {r['r']:.5f} / fg {r['r_fg']:.5f}" if r["kind"] == "depth" else f"IoU {r['iou']:.4f}"
    rows.setdefault(key, {})[r["image"]] = v
for (src, kind, size), v in sorted(rows.items(), key=lambda kv: (kv[0][1], kv[0][2], kv[0][0])):
    print(f"| {src} | {kind} | {size} | {v.get('plain-lindgren', '')} | {v.get('outdoor-fishmonger', '')} | {v.get('glasses-hammock', '')} |")
