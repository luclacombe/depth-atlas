"""Download the pinned ONNX files the M4 spike measures into spikes/m4-models/models/ (gitignored).

usage: python3 scripts/fetch_models.py [name ...]     (no names = all)
Each file lands at models/<name>/<path in repo>. Re-running skips files already complete.
"""
import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MODELS = json.loads((ROOT / "models.json").read_text())


def fetch(name: str) -> None:
    m = MODELS[name]
    for f in m["files"]:
        dst = ROOT / "models" / name / f
        url = f"https://huggingface.co/{m['repo']}/resolve/{m['rev']}/{f}"
        req = urllib.request.Request(url, headers={"User-Agent": "portrait-lab-m4-spike/0.1"})
        with urllib.request.urlopen(req) as r:
            size = int(r.headers.get("Content-Length", 0))
            if dst.exists() and dst.stat().st_size == size:
                print(f"ok   {name}/{f} ({size / 1e6:.1f} MB)")
                continue
            dst.parent.mkdir(parents=True, exist_ok=True)
            tmp = dst.with_suffix(dst.suffix + ".part")
            with open(tmp, "wb") as out:
                while chunk := r.read(1 << 20):
                    out.write(chunk)
            tmp.rename(dst)
            print(f"got  {name}/{f} ({size / 1e6:.1f} MB)")


if __name__ == "__main__":
    for n in sys.argv[1:] or list(MODELS):
        fetch(n)
