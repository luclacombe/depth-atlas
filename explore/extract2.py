"""Sharper signals on the face crop (run after extract.py).

- depth_hd.npy: Depth Anything V2 Large run at two input sizes on the crop. Low-res pass gives the global
  shape, high-res pass gives fine detail; we keep low frequencies from the first and high frequencies from
  the second ("boosting"-style merge).
- normals.npy: Marigold normals v1-1 (diffusion-based), image convention: x right, y down, z toward viewer.

Usage: uv run extract2.py signals/<stem> [...]
"""
import sys
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from scipy.ndimage import gaussian_filter

dev = "mps" if torch.backends.mps.is_available() else "cpu"
_da = _mg = None


def depth_at(im: Image.Image, size: int) -> np.ndarray:
    global _da
    from transformers import AutoImageProcessor, AutoModelForDepthEstimation

    if _da is None:
        rid = "depth-anything/Depth-Anything-V2-Large-hf"
        _da = (AutoImageProcessor.from_pretrained(rid), AutoModelForDepthEstimation.from_pretrained(rid).to(dev).eval())
    proc, model = _da
    x = proc(images=im, size={"height": size, "width": size}, keep_aspect_ratio=False, return_tensors="pt")
    with torch.no_grad():
        d = model(pixel_values=x["pixel_values"].to(dev)).predicted_depth[:, None]
    d = F.interpolate(d, size=im.size[::-1], mode="bicubic", align_corners=False)
    return d[0, 0].float().cpu().numpy()


def depth_hd(im: Image.Image) -> np.ndarray:
    lo = depth_at(im, 518)
    hi = depth_at(im, 1036)
    A = np.stack([hi.ravel(), np.ones(hi.size)], 1)  # align hi to lo scale/offset
    a, b = np.linalg.lstsq(A, lo.ravel(), rcond=None)[0]
    hi = a * hi + b
    s = 6
    d = gaussian_filter(lo, s) + (hi - gaussian_filter(hi, s))
    lo_, hi_ = np.percentile(d, [1, 99.5])
    return np.clip((d - lo_) / (hi_ - lo_ + 1e-8), 0, 1).astype(np.float32)


def marigold_normals(im: Image.Image) -> np.ndarray:
    global _mg
    from diffusers import MarigoldNormalsPipeline

    if _mg is None:
        _mg = MarigoldNormalsPipeline.from_pretrained(
            "prs-eth/marigold-normals-v1-1", variant="fp16", torch_dtype=torch.float16).to(dev)
        _mg.set_progress_bar_config(disable=True)
    out = _mg(im, num_inference_steps=4, ensemble_size=4, processing_resolution=1024, match_input_resolution=True)
    n = np.asarray(out.prediction)[0].astype(np.float32)  # H,W,3 in [-1,1]; Marigold: x right, y up, z out
    n[..., 1] *= -1  # -> y down (image convention used by effects.py)
    return n / (np.linalg.norm(n, axis=2, keepdims=True) + 1e-8)


if __name__ == "__main__":
    for s in sys.argv[1:]:
        d = Path(s)
        im = Image.open(d / "image.png").convert("RGB")
        np.save(d / "depth_hd.npy", depth_hd(im))
        n = marigold_normals(im)
        if not np.isfinite(n).all():
            raise SystemExit(f"NaNs in normals for {d.name} (fp16 on MPS?)")
        np.save(d / "normals.npy", n)
        Image.fromarray(((n * 0.5 + 0.5) * 255).astype(np.uint8)).save(d / "normals.png")
        print("ok", d.name, flush=True)
