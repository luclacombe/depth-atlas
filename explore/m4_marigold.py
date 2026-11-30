"""M4: Marigold normals (the lab's normals) on the test photos, timed, as the quality reference for normals.

Lab settings (extract2.py): 4 steps, ensemble 4, processing resolution 1024, fp16 on MPS. Also timed: 1 step x 1
(the cheapest setting, closest to what a browser could ever run).
usage: HF_HUB_DISABLE_XET=1 uv run python m4_marigold.py [photo ...]
"""
import json
import sys
import time

import numpy as np
import torch
from diffusers import MarigoldNormalsPipeline
from PIL import Image

from m4_photos import OUT, SPIKE, crop

dev = "mps" if torch.backends.mps.is_available() else "cpu"
pipe = MarigoldNormalsPipeline.from_pretrained("prs-eth/marigold-normals-v1-1", variant="fp16",
                                               torch_dtype=torch.float16).to(dev)
pipe.set_progress_bar_config(disable=True)
log = open(SPIKE / "results/marigold_times.jsonl", "a")
for ph in sys.argv[1:] or ["fishmonger", "cat", "boots", "lighthouse", "sunflower", "lake"]:
    im = Image.fromarray(crop(ph))
    for steps, ens in [(4, 4), (1, 1)]:
        t = time.perf_counter()
        out = pipe(im, num_inference_steps=steps, ensemble_size=ens, processing_resolution=1024,
                   match_input_resolution=True)
        if dev == "mps":
            torch.mps.synchronize()
        ms = (time.perf_counter() - t) * 1000
        n = np.asarray(out.prediction)[0].astype(np.float32)
        n[..., 1] *= -1  # Marigold y up -> image y down (lab convention)
        n /= np.linalg.norm(n, axis=2, keepdims=True) + 1e-8
        if (steps, ens) == (4, 4):
            np.savez_compressed(OUT / "signals" / ph / "marigold.npz", normals=n)
        log.write(json.dumps({"photo": ph, "steps": steps, "ensemble": ens, "device": dev, "ms": round(ms)}) + "\n")
        log.flush()
        print(ph, steps, ens, f"{ms / 1000:.1f} s", flush=True)
