"""518 vs 1036 vs two-scale merge, per signals.md §1.3, on the browser's raw WASM fp32 depth (= Python fp32).

Merge on the raw upsampled depth (before normalising), like explore/appref/signals_onnx.depth_1024:
align 1036 to 518 by least-squares scale + offset, then blur(lo, 6) + (hi - blur(hi, 6)), then
normalise p1..p99.5. Writes out/<image>/scales.png (lo | hi | merged | |merged - lo| x8, all normalised)
and prints how much the merge changes the normalised depth and the high-frequency energy of hi vs lo.
The visual decision at kd = 0.12 was made by the Python session (research/M0.md); this is supporting data.

usage: uv run --project ../../explore python compare_scales.py
"""
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from ref import bilinear, normalise

OUT = Path(__file__).resolve().parent / "out"


def raw_up(d: Path, size: int) -> np.ndarray:
    raw = np.fromfile(d / f"depth_wasm_fp32_{size}_raw.f32", np.float32).reshape(size, size)
    return bilinear(raw, 1024, 1024).astype(np.float64)


def main() -> None:
    for d in sorted(p for p in OUT.iterdir() if (p / "depth_wasm_fp32_1036_raw.f32").exists()):
        lo, hi = raw_up(d, 518), raw_up(d, 1036)
        a, b = np.linalg.lstsq(np.c_[hi.ravel(), np.ones(hi.size)], lo.ravel(), rcond=None)[0]
        hi = a * hi + b
        merged = gaussian_filter(lo, 6) + (hi - gaussian_filter(hi, 6))
        nlo, nhi, nm = normalise(lo), normalise(hi), normalise(merged)
        diff = np.abs(nm - nlo)
        hf = lambda x: np.abs(x - gaussian_filter(x, 6)).mean()
        print(f"{d.name:22} mean|merged-lo| {diff.mean():.4f}  p99 {np.percentile(diff, 99):.4f}  HF energy hi/lo {hf(nhi) / hf(nlo):.2f}")
        img = (np.concatenate([nlo, nhi, nm, np.clip(diff * 8, 0, 1)], axis=1) * 255).astype(np.uint8)
        Image.fromarray(img).resize((img.shape[1] // 2, img.shape[0] // 2), Image.Resampling.LANCZOS).save(d / "scales.png")


if __name__ == "__main__":
    main()
