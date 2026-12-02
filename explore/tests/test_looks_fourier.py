"""Fourier family and relief twins against the lab (docs/spec/looks.md 5 point 2, unit L3).

The twins and the lab get the same fields (v0's depth-derived normals, the fixture's mask) on the committed fixtures
a and b. Relief rides along here because it reads the same field module (appref/fourier.py).
"""
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from appref import looks_depth, looks_fourier

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import export_fixtures as ef  # noqa: E402


@pytest.fixture(scope="module", params=["a", "b"])
def fields(request):
    f = ef.Fixture(request.param).fields()
    return f, SimpleNamespace(lum=f.lum, eq=f.eq, n=f.normal, mask=f.mask)


def gap(twin, lab):
    """(MAE, max) per channel, in 1/255."""
    d = np.abs(np.asarray(twin, np.float64) - np.asarray(lab, np.float64)).reshape(-1, 3) * 255
    return d.mean(0), d.max(0)


def twin(look, f, **overrides):
    return looks_fourier.render(look, "default", overrides, f, {})


def test_fourier_rgb_matches_round2(fields):
    """Measured on fixtures a and b (L3): MAE <= 0.043/255, max 0.24/255. What is left is the lab's DC residue (the
    twin sets the DC bin to exactly 0, see appref/fourier.py) and float32 vs float64 pow."""
    import round2

    f, s = fields
    mae, mx = gap(twin("fourier-rgb", f), round2.fourier_rgb(s))
    assert mae.max() <= 0.1 and mx.max() <= 0.5, (mae, mx)


def test_fourier_swap_matches_round2(fields):
    """Measured on a and b (L3): MAE <= 1e-4/255, max 1e-3/255 (the sunset ramp in float32)."""
    import round2

    f, s = fields
    mae, mx = gap(twin("fourier-swap", f), round2.fourier_swap(s))
    assert mae.max() <= 0.01 and mx.max() <= 0.05, (mae, mx)


@pytest.mark.parametrize("band, f0_f1", [("low", (0.0175, 0.035)), ("mid", (0.035, 0.07)), ("high", (0.07, 0.14))])
def test_fourier_band_matches_round2_at_each_band(fields, band, f0_f1):
    """The default (mid) is the lab's band; low and high are an octave either side. Measured on a and b (L3): exact
    to 1e-3/255."""
    import round2

    f, s = fields
    mae, mx = gap(twin("fourier-band", f, band=band), round2.fourier_bandpass(s, *f0_f1))
    assert mae.max() <= 0.01 and mx.max() <= 0.05, (mae, mx)


def test_fourier_rgb_order_permutes_the_channels(fields):
    f, _ = fields
    rgb = twin("fourier-rgb", f)
    np.testing.assert_array_equal(twin("fourier-rgb", f, order="gbr"), rgb[..., [1, 2, 0]])
    np.testing.assert_array_equal(twin("fourier-rgb", f, order="brg"), rgb[..., [2, 0, 1]])


def test_relief_vs_round2_raw_relief_is_approximate(fields):
    """Recorded, not gated (looks.md 5). Measured on a and b (L3): MAE 4.2 and 6.7/255 over the frame (9.9 and 12.5
    inside the subject, p99 about 68), max 188 and 161. Almost all of it is the lab clipping nz at 0.25 before it
    integrates the normals (3% and 7% of the subject's pixels): that changes the std the detail is divided by. With
    no clip the gap inside the subject drops to 3.1 and 2.4/255. The bound only catches a broken field."""
    import round2

    f, s = fields
    mae, _ = gap(looks_depth.render("relief", "default", {}, f, {}), round2.raw_relief(s))
    assert mae.max() <= 10, mae
