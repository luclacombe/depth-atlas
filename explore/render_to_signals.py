"""Turn a Blender render (blender/render_glb.py output) into a signals/ folder, so every 2D effect
(bands, moire, topo, ...) can run on a NEW VIEWPOINT of a 3D model.

Usage: uv run render_to_signals.py <render_dir> <tag e.g. y+25> <out_signals_dir> [--look tex]
Writes image.png, mask.png, depth_hd.npy (bigger = closer, like Depth Anything), normals.npy (y-down, +z to camera).
"""
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from effects import N

r, tag, out = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
look = sys.argv[sys.argv.index("--look") + 1] if "--look" in sys.argv else "tex"
out.mkdir(parents=True, exist_ok=True)


def fit(a, interp=cv2.INTER_AREA):
    if a.shape[0] == N:
        return a
    return np.dstack([cv2.resize(a[..., i], (N, N), interpolation=interp) for i in range(a.shape[2])]) if a.ndim == 3 \
        else cv2.resize(a, (N, N), interpolation=interp)


d = np.load(r / f"{tag}_depth.npy")
n = np.load(r / f"{tag}_normal.npy")
a = fit(d[..., 3].astype(np.float32))
z = fit(d[..., 0].astype(np.float32), cv2.INTER_NEAREST)
nn = fit(n[..., :3].astype(np.float32), cv2.INTER_NEAREST)
m = a > 0.5

disp = np.zeros_like(z)
disp[m] = 1.0 / np.maximum(z[m], 1e-6)  # disparity-like: closer = bigger
disp[~m] = disp[m].min() * 0.97  # background sits just behind the subject
nn[..., 1] *= -1  # Blender camera +y up -> project convention y-down
nn[~m] = (0, 0, 1)
nn /= np.linalg.norm(nn, axis=2, keepdims=True) + 1e-8

rgba = np.asarray(Image.open(r / f"{tag}_{look}.png").convert("RGBA")).astype(np.float32) / 255
rgba = fit(rgba)
canvas = np.array([13, 17, 23], np.float32) / 255
img = rgba[..., :3] * rgba[..., 3:] + canvas * (1 - rgba[..., 3:])

Image.fromarray((img * 255).round().astype(np.uint8)).save(out / "image.png")
Image.fromarray((np.clip(a, 0, 1) * 255).round().astype(np.uint8)).save(out / "mask.png")
np.save(out / "depth_hd.npy", disp.astype(np.float32))
np.save(out / "normals.npy", nn.astype(np.float32))
print("signals:", out)
