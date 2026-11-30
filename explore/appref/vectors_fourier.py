"""Test vectors for render/fields/{fft,clahe,relief,fourier}.ts (engine.md 4.2, unit U4b).

Each case returns (arrays, extra) for tools/export_test_vectors.py's <case>.json + <case>.f32 format.
Run alone: uv run --project explore python -m appref.vectors_fourier (fixture_a reads app/fixtures/a).
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from . import fourier as F
from .derive import derive

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "app" / "src" / "render" / "testdata" / "fields"


def fft_case():
    """numpy.fft.fft2 / ifft2 of a complex 32 x 32 array, in float64 (stored as float32: compare loosely)."""
    rng = np.random.default_rng(7)
    z = rng.standard_normal((32, 32)) + 1j * rng.standard_normal((32, 32))
    fz, iz = np.fft.fft2(z), np.fft.ifft2(z)
    return dict(re=z.real, im=z.imag, fftRe=fz.real, fftIm=fz.imag, ifftRe=iz.real, ifftIm=iz.imag), dict(n=32)


def clahe_case():
    """cv2 16-bit CLAHE on four inputs: full range at clip 2.5 (limit 1), a narrow range at clip 1000 (limit 3:
    clipping with a residual to spread), clip 0 (no clipping), and 128 px tiles as at 1024 (2 x 2 tiles of a
    256 px image), where cv2's fused multiply-add in the interpolation decides some pixels."""
    rng = np.random.default_rng(11)

    def img(n, lo, hi):
        y, x = np.mgrid[0:n, 0:n] / n
        a = 0.6 * np.sin(5 * x + 3 * y) * x + 0.4 * gaussian_filter(rng.random((n, n)), 1.5) + 0.2 * rng.random((n, n))
        a = (a - a.min()) / (a.max() - a.min())
        return (lo + a * (hi - lo)).astype(np.uint16)

    inputs = [("full", img(64, 0, 65535), 2.5, 8), ("narrow", img(128, 30000, 30400), 1000.0, 8),
              ("noclip", img(128, 1000, 60000), 0.0, 8), ("tile128", img(256, 0, 65535), 2.5, 2)]
    arrays, meta = {}, []
    for name, u, clip, tiles in inputs:
        arrays[f"{name}In"] = u.astype(np.float32)
        arrays[f"{name}Out"] = F.clahe16(u, clip, tiles).astype(np.float32)
        meta.append(dict(name=name, n=int(u.shape[0]), clip=clip, tiles=tiles))
    return arrays, dict(inputs=meta)


def synthetic(n=64, seed=0):
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:n, 0:n].astype(np.float64)
    r = np.hypot(x - n / 2, y - n * 0.45)
    depth = 0.3 * gaussian_filter(rng.random((n, n)), 2) + 0.6 * np.exp(-(r / (0.3 * n)) ** 2)
    depth = ((depth - depth.min()) / (depth.max() - depth.min())).astype(np.float32)
    mask = np.clip((0.35 * n - r) / 2 + 0.5, 0, 1).astype(np.float32)
    img = np.dstack([x / n, 0.5 + 0.5 * np.sin(y / 5), gaussian_filter(rng.random((n, n)), 1.5)]) * 255
    return np.clip(img, 0, 255).astype(np.uint8), depth, mask


def group_outputs(f):
    """Every output channel of the three groups, keyed as the TS tests name them."""
    rel = F.relief(f.ds, f.eq, f.mask)
    t, tb = F.tone(f.lum)
    f0, f1 = F.fourier(f.lum, f.eq, f.normal[..., 0])
    names = ["phaseLum", "phaseEq", "phaseNx", "swap", "bandLow", "bandMid", "bandHigh"]
    chans = [f0[..., i] for i in range(4)] + [f1[..., i] for i in range(3)]
    return dict(relief=rel, tone=t, toneBlur=tb, **dict(zip(names, chans)))


def group_inputs(f):
    return dict(lum=f.lum, eq=f.eq, mask=f.mask, nx=f.normal[..., 0], ds=f.ds)


def synthetic_case():
    """All three groups at 64 x 64 on derive's synthetic fields (inputs included: the TS test feeds them as is)."""
    f = derive(*synthetic()).as_float32()
    return {**group_inputs(f), **group_outputs(f)}, dict(n=64)


def flat_case():
    """Constant photo and depth: every channel is finite (zeros, or 0.5 for the band-passes)."""
    img, depth, mask = synthetic()
    f = derive(np.full_like(img, 128), np.full_like(depth, 0.4), mask).as_float32()
    return {**group_inputs(f), **group_outputs(f)}, dict(n=64)


def fixture_a_case():
    """Fixture a at 1024 at 4096 seeded pixels (the TS test derives its own fields from the fixture files)."""
    fx = ROOT / "app" / "fixtures" / "a"
    im = np.asarray(Image.open(fx / "image.png").convert("RGB"))
    d = (np.fromfile(fx / "depth.u16", "<u2").reshape(1024, 1024) / 65535).astype(np.float32)
    m = (np.fromfile(fx / "mask.u8", np.uint8).reshape(1024, 1024) / 255).astype(np.float32)
    f = derive(im, d, m).as_float32()
    idx = np.sort(np.random.default_rng(42).choice(1024 * 1024, 4096, replace=False))
    return dict(index=idx.astype(np.float32), **{k: v.ravel()[idx] for k, v in group_outputs(f).items()}), \
        dict(n=1024, fixture="a")


CASES = {"fft": fft_case, "clahe": clahe_case, "synthetic": synthetic_case, "flat": flat_case,
         "fixture_a": fixture_a_case}


def main():
    sys.path.insert(0, str(ROOT / "tools"))
    from export_test_vectors import write_case  # noqa: PLC0415

    for name, fn in CASES.items():
        arrays, extra = fn()
        write_case(name, arrays, extra, out=OUT)


if __name__ == "__main__":
    main()
