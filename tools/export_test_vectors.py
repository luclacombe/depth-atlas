"""Unit-test vectors for the app, from the Python reference (explore/appref).

    uv run --project explore python tools/export_test_vectors.py            # every set
    uv run --project explore python tools/export_test_vectors.py signals    # only some sets (v0 = the cases below)

Registry. Vectors come in sets, each with an output folder and named cases:
- v0, below: the derive step (appref/derive.py) -> app/src/render/testdata/derive/. Synthetic 64 x 64 cases cover the
  formulas and both fallbacks; `fixture_a` holds the fields of fixture a (1024, from the quantised fixture files,
  float32 like the textures) at 4096 seeded pixels.
- every explore/appref/vectors_<set>.py module. Such a module exports
    OUT: str, the output folder relative to the repo root (e.g. "app/src/signals/testdata")
    CASES: dict[str, Callable[[], tuple[dict[str, np.ndarray], dict]]], case name -> function returning
      (arrays, extra): named arrays, written in dict order, and JSON-able extra manifest keys (shapes, constants).
Each case becomes <OUT>/<case>.json (manifest: case, arrays [{name, length}], then extra) and <OUT>/<case>.f32 (the
arrays as float32 little-endian, flattened row-major, concatenated in manifest order). Case names are unique per
folder across sets (checked); a case a set drops: delete its files by hand. Fixture cases read app/fixtures (signals_onnx.load_outputs): run
tools/export_fixtures.py first.
"""
from __future__ import annotations

import importlib
import json
import sys
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "explore"))
from appref import signals_onnx as so  # noqa: E402
from appref.derive import derive  # noqa: E402

APPREF = ROOT / "explore" / "appref"
FIELDS = ["ds", "eq", "m15", "m08", "detail", "eqBg", "detBg", "lumBg", "nx", "ny", "nz", "mask", "lum"]


def write_case(out: Path, name: str, arrays: dict, extra: dict):
    out.mkdir(parents=True, exist_ok=True)
    order, chunks = [], []
    for k, v in arrays.items():
        v = np.ascontiguousarray(v, dtype="<f4").ravel()
        order.append(dict(name=k, length=int(v.size)))
        chunks.append(v)
    (out / f"{name}.f32").write_bytes(b"".join(c.tobytes() for c in chunks))
    (out / f"{name}.json").write_text(json.dumps(dict(case=name, arrays=order, **extra), indent=1) + "\n")
    print(out.relative_to(ROOT) / name, sum(o["length"] for o in order) * 4, "bytes")


# ---------------- v0: derive ----------------
def field_arrays(f):
    a = dict(ds=f.ds, eq=f.eq, m15=f.m15, m08=f.m08, detail=f.detail, eqBg=f.eqBg, detBg=f.detBg, lumBg=f.lumBg,
             nx=f.normal[..., 0], ny=f.normal[..., 1], nz=f.normal[..., 2], mask=f.mask, lum=f.lum)
    return {k: np.asarray(v, np.float32) for k, v in a.items()}


def synthetic(n=64, seed=0):
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:n, 0:n].astype(np.float64)
    r = np.hypot(x - n / 2, y - n * 0.45)
    depth = 0.3 * gaussian_filter(rng.random((n, n)), 2) + 0.6 * np.exp(-(r / (0.3 * n)) ** 2)
    depth = ((depth - depth.min()) / (depth.max() - depth.min())).astype(np.float32)
    mask = np.clip((0.35 * n - r) / 2 + 0.5, 0, 1).astype(np.float32)  # disc with a 2 px soft edge
    img = (np.dstack([x / n, 0.5 + 0.5 * np.sin(y / 5), gaussian_filter(rng.random((n, n)), 1.5)]) * 255)
    return np.clip(img, 0, 255).astype(np.uint8), depth, mask


def derive_case(img, depth, mask):
    f = derive(img, depth, mask).as_float32()
    arrays = dict(image=img.astype(np.float32), depth=depth, maskIn=mask, **field_arrays(f))
    return arrays, dict(n=int(depth.shape[0]), subject_fallback=f.subject_fallback,
                        background_fallback=f.background_fallback)


def basic():
    return derive_case(*synthetic())


def nosubject():
    img, depth, mask = synthetic()
    small = np.zeros_like(mask)
    small[2:5, 2:5] = 1  # 9 px < 1%: subject fallback
    return derive_case(img, depth, small)


def nobackground():
    img, depth, mask = synthetic()
    return derive_case(img, depth, np.ones_like(mask))


def flat():
    img, depth, mask = synthetic()
    return derive_case(np.full_like(img, 128), np.full_like(depth, 0.4), mask)


def blur():
    """scipy.ndimage.gaussian_filter on a delta and a step (float64 and float32 input), n = 32: radius
    int(4s + 0.5) and reflect borders, incl. sigma 10 whose radius 40 exceeds n (multiple reflections)."""
    n = 32
    delta = np.zeros((n, n))
    delta[5, 20] = 1
    step = np.zeros((n, n))
    step[:, :11] = 1
    step[:3, :] += 0.5
    arrays = dict(delta=delta, step=step)
    for s in (0.8, 1.5, 6, 10):
        arrays[f"delta_{s}"] = gaussian_filter(delta, s)
        arrays[f"step_{s}"] = gaussian_filter(step, s)
        arrays[f"step32_{s}"] = gaussian_filter(step.astype(np.float32), s)
    return arrays, dict(n=n, sigmas=[0.8, 1.5, 6, 10])


def fixture_a():
    out = so.load_outputs("a")
    f = derive(so.load_image("a"), out["depth"], out["mask-person"]).as_float32()
    idx = np.sort(np.random.default_rng(42).choice(1024 * 1024, 4096, replace=False))
    arrays = dict(index=idx.astype(np.float32), **{k: v.ravel()[idx] for k, v in field_arrays(f).items()})
    return arrays, dict(n=1024, fixture="a", subject_fallback=f.subject_fallback,
                        background_fallback=f.background_fallback)


V0 = ("app/src/render/testdata/derive",
      dict(blur=blur, basic=basic, nosubject=nosubject, nobackground=nobackground, flat=flat, fixture_a=fixture_a))


# ---------------- registry ----------------
def vector_sets() -> dict[str, tuple[str, dict]]:
    """Set name -> (OUT, CASES): v0, then every appref/vectors_<set>.py."""
    sets = {"v0": V0}
    for p in sorted(APPREF.glob("vectors_*.py")):
        mod = importlib.import_module(f"appref.{p.stem}")
        sets[p.stem.removeprefix("vectors_")] = (mod.OUT, mod.CASES)
    return sets


def check_sets(sets: dict):
    seen = {}
    for name, (out, cases) in sets.items():
        for c in cases:
            key = Path(out) / c
            if key in seen:
                raise ValueError(f"{key}: written by sets {seen[key]} and {name}")
            seen[key] = name


def main():
    sets = vector_sets()
    check_sets(sets)
    only = sys.argv[1:]
    if unknown := set(only) - set(sets):
        sys.exit(f"unknown sets {sorted(unknown)}; known: {sorted(sets)}")
    for name, (out, cases) in sets.items():
        if only and name not in only:
            continue
        for case, fn in cases.items():
            write_case(ROOT / out, case, *fn())


if __name__ == "__main__":
    main()
