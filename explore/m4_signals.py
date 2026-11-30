"""M4: run candidate models on onnxruntime CPU over the test photos; save 1024 signals and the browser inputs.

usage: uv run python m4_signals.py <model[:dtype]> [...] [--photos a,b]
Writes spikes/m4-models/out/signals/<photo>/<model>_<dtype>.npz (mask | depth [+ normals] | feats)
and appends CPU timings to spikes/m4-models/results/cpu_times.jsonl.
"""
from __future__ import annotations

import json
import sys

import numpy as np

from m4_models import SPEC, normalise, run, to_mask, up
from m4_photos import OUT, PHOTOS, SPIKE, crop


def unit(n):
    return (n / (np.linalg.norm(n, axis=2, keepdims=True) + 1e-8)).astype(np.float32)


def depth_signals(outs: dict, name: str) -> dict:
    """Relative inverse depth (bigger = closer) normalised p1..p99.5, plus normals in the lab convention
    (x right, y down, z toward the viewer) when the model gives them."""
    normals = None
    if name in ("dav2s", "dav2b", "dads"):
        d = np.squeeze(next(iter(outs.values())))
        inv = d
    elif name == "da3s":
        d = np.squeeze(outs["predicted_depth"])  # metric-like depth: bigger = farther
        inv = 1.0 / np.maximum(d, 1e-6)
    elif name == "metric3ds":
        d = np.squeeze(outs[[k for k in outs if "depth" in k][0]])
        inv = 1.0 / np.maximum(d, 1e-6)
        nk = [k for k in outs if "normal" in k]
        if nk:
            n = np.squeeze(outs[nk[0]])[:3].transpose(1, 2, 0)  # (H, W, 3)
            normals = n
    elif name == "moge2s":
        pts = np.squeeze(outs["points"])  # (H, W, 3), OpenCV camera: x right, y down, z forward
        inv = 1.0 / np.maximum(pts[..., 2], 1e-6)
        n = np.squeeze(outs["normal"])  # OpenCV convention: z forward (away from the viewer)
        normals = n * np.array([1, 1, -1], np.float32)
    else:
        raise KeyError(name)
    res = {"depth": normalise(up(inv)), "raw": inv.astype(np.float32)}
    if normals is not None:
        if name == "metric3ds":
            normals = normals * np.array([1, 1, -1], np.float32)  # Metric3D: camera coords, z forward
        n = np.dstack([up(normals[..., i]) for i in range(3)])
        res["normals"] = unit(n)
    return res


def main(args: list[str]) -> None:
    photos = list(PHOTOS)
    if "--photos" in args:
        i = args.index("--photos")
        photos = args[i + 1].split(",")
        args = args[:i] + args[i + 2:]
    log = open(SPIKE / "results/cpu_times.jsonl", "a")
    for a in args:
        a, _, size = a.partition("@")
        name, _, dtype = a.partition(":")
        dtype = dtype or next(iter(SPEC[name]["files"]))
        size = int(size) if size else None
        suffix = f"_{size}" if size else ""
        kind = SPEC[name]["kind"]
        for ph in photos:
            img = crop(ph)
            outs, ms = run(img, name, dtype, photo=ph, size=size)
            dst = OUT / "signals" / ph / f"{name}_{dtype}{suffix}.npz"
            dst.parent.mkdir(parents=True, exist_ok=True)
            if kind == "mask":
                np.savez_compressed(dst, mask=to_mask(outs, name))
            elif kind == "edges":
                np.savez_compressed(dst, edges=np.squeeze(outs["edges"]).astype(np.float32))
            elif kind == "depth":
                np.savez_compressed(dst, **depth_signals(outs, name))
            else:
                h = outs[SPEC[name]["out"]][0, SPEC[name]["skip"]:]
                g = int(round(np.sqrt(h.shape[0])))
                np.savez_compressed(dst, feats=h.reshape(g, g, -1).astype(np.float32))
            shapes = {k: list(v.shape) for k, v in outs.items()}
            log.write(json.dumps({"model": name, "dtype": dtype, "photo": ph, "size": size, "cpu_ms": round(ms), "outs": shapes}) + "\n")
            print(f"{name}:{dtype} {ph} {ms:.0f} ms {shapes}", flush=True)


if __name__ == "__main__":
    main(sys.argv[1:])
