"""Run fal.ai 3D / geometry models on extracted signals and download every output file.

Key: FAL_KEY from ../.env (never printed). Inputs come from signals/<stem>/image.png + mask.png.
Usage: uv run fal_run.py <model> signals/<stem> [...]     (model = key of MODELS, or 'all')
       uv run fal_run.py resume      (finish downloads from saved result.json files)
Outputs: out/fal/<stem>/<model>/  (files + result.json)
"""
import json
import os
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent
for line in (ROOT.parent / ".env").read_text().splitlines():
    if line.startswith("FAL_KEY="):
        os.environ["FAL_KEY"] = line.split("=", 1)[1].strip()
import fal_client  # noqa: E402  (reads FAL_KEY from env)

OUT = ROOT / "out" / "fal"


def cutout(d: Path, pad_bg=None):
    """RGBA cutout (object models want the background removed). pad_bg -> flatten onto that colour."""
    img = np.asarray(Image.open(d / "image.png").convert("RGB"))
    m = np.asarray(Image.open(d / "mask.png").convert("L"))
    rgba = np.dstack([img, m])
    p = OUT / d.name / "_inputs"
    p.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgba).save(p / "cutout.png")
    Image.fromarray(((m > 127) * 255).astype(np.uint8)).save(p / "mask_bin.png")
    return p / "cutout.png", p / "mask_bin.png"


def up(path):
    return fal_client.upload_file(str(path))


# name -> (endpoint, build_args(d, urls)) ; urls = dict(image, cutout, mask)
MODELS = {
    "idol": ("speridlabs/idol", lambda u: dict(image_url=u["cutout"], image_type="real", num_gaussians=524288, seed=7)),
    "sam3d": ("fal-ai/sam-3/3d-objects", lambda u: dict(image_url=u["image"], mask_urls=[u["mask"]], seed=7)),
    "moge3": ("microsoft/moge-3", lambda u: dict(image_url=u["image"], apply_mask=False)),
    "trellis2": ("fal-ai/trellis-2", lambda u: dict(image_url=u["cutout"], resolution=1024, seed=7)),
    "relief": ("meshy/relief", lambda u: dict(image_url=u["cutout"], variant="high", remove_base=True)),
    # 2D maps (for the moire/bands signal fields)
    "patina": ("fal-ai/patina", lambda u: dict(image_url=u["image"], maps=["normal", "height", "basecolor"], seed=7)),
    "irisz": ("speridlabs/iris-z", lambda u: dict(image_url=u["image"], resolution="1024", num_inference_steps=8,
                                                 ensemble_size=5, seed=7)),
    "marigold_n": ("fal-ai/marigold-v2", lambda u: dict(image_url=u["image"], prediction_type="normals",
                                                        image_size={"width": 1024, "height": 1024}, seed=7)),
    "hunyuan": ("fal-ai/hunyuan-3d/v3.1/pro/image-to-3d", lambda u: dict(input_image_url=u["cutout"])),
}


def files_in(obj, prefix=""):
    """Yield (name, url) for every File-like dict in the result."""
    if isinstance(obj, dict):
        if isinstance(obj.get("url"), str) and obj["url"].startswith("http"):
            yield prefix or "file", obj["url"], obj.get("file_name") or ""
        for k, v in obj.items():
            if k != "url":
                yield from files_in(v, f"{prefix}_{k}" if prefix else k)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from files_in(v, f"{prefix}{i}")


def fetch(url, dest: Path, size=None, tries=4):
    """Download with a timeout; skip if already complete (size matches)."""
    import shutil
    if dest.exists() and (size is None or dest.stat().st_size == size):
        return
    for t in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=60) as r, open(dest, "wb") as f:
                shutil.copyfileobj(r, f, 1 << 20)
            if size is None or dest.stat().st_size == size:
                return
        except Exception as e:  # noqa: BLE001
            print(f"  retry {dest.name}: {e}", flush=True)
    raise RuntimeError(f"download failed: {dest}")


def download_all(od: Path):
    res = json.loads((od / "result.json").read_text())
    for key, url, fname in files_in(res):
        ext = Path(fname).suffix or Path(url.split("?")[0]).suffix or ".bin"
        fetch(url, od / f"{key}{ext}", find_size(res, url))


def find_size(obj, url):
    if isinstance(obj, dict):
        if obj.get("url") == url:
            return obj.get("file_size")
        return next((s for v in obj.values() if (s := find_size(v, url)) is not None), None)
    if isinstance(obj, list):
        return next((s for v in obj if (s := find_size(v, url)) is not None), None)
    return None


def run_one(name, d: Path, urls):
    ep, build = MODELS[name]
    od = OUT / d.name / name
    od.mkdir(parents=True, exist_ok=True)
    print(f"-> {name} {d.name}", flush=True)
    res = fal_client.subscribe(ep, arguments=build(urls))
    (od / "result.json").write_text(json.dumps(res, indent=2))
    download_all(od)
    print(f"ok {name} {d.name}: {sorted(p.name for p in od.iterdir())}", flush=True)


if __name__ == "__main__":
    if sys.argv[1] == "resume":  # re-download every result.json under out/fal (no new generations)
        for rj in sorted(OUT.glob("*/*/result.json")):
            download_all(rj.parent)
            print("complete:", rj.parent.relative_to(OUT), flush=True)
        sys.exit()
    which = sys.argv[1]
    names = list(MODELS) if which == "all" else which.split(",")
    jobs = []
    for a in sys.argv[2:]:
        d = Path(a)
        c, m = cutout(d)
        urls = dict(image=up(d / "image.png"), cutout=up(c), mask=up(m))
        jobs += [(n, d, urls) for n in names]
    with ThreadPoolExecutor(6) as ex:
        futs = [ex.submit(run_one, *j) for j in jobs]
        for f, j in zip(futs, jobs):
            try:
                f.result()
            except Exception as e:  # keep the other jobs going
                print(f"FAIL {j[0]} {j[1].name}: {type(e).__name__}: {str(e)[:400]}", flush=True)
