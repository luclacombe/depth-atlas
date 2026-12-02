"""Look twins after v0 (docs/spec/looks.md sections 2 and 5): the look kit (appref/looks_common.py) against the lab
helpers, every looks_<family>.py module's contract, and each look's regression against its lab function.

The lab regression feeds the lab function the same fields as the twin (v0's depth-derived normals, the fixture's
mask), on the committed fixtures a and b, so no personal data is needed. Each tolerance is the measured gap with
headroom, recorded in the look unit's PR (looks.md 5 point 2: at most MAE 1/255, max 4/255).
"""
import importlib
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest
from PIL import Image

from appref import looks_common as C

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import export_fixtures as ef  # noqa: E402

MODULES = [importlib.import_module(f"appref.{p.stem}") for p in sorted((ROOT / "explore" / "appref").glob("looks_*.py"))
           if p.stem != "looks_common"]


@pytest.fixture(scope="module", params=["a", "b"])
def fixture(request):
    fx = ef.Fixture(request.param)
    fx.name = request.param
    return fx


# ---------------- the kit against the lab ----------------
def test_contour_bayer_shade_rim_match_the_lab(fixture):
    import round2

    f = fixture.fields()
    v = f.eq * np.float32(45)
    np.testing.assert_array_equal(C.contour(v, 1.0), round2.contour(v, 1.0))
    np.testing.assert_array_equal(C.bayer8(), round2.bayer(8))
    lab = SimpleNamespace(n=f.normal)
    for vec in [(-0.7, -0.5, 0.55), (-0.8, -0.4, 0.45)]:
        np.testing.assert_allclose(C.shade(f.normal, C.light(*C.light_angles(vec))), round2.shade(f.normal, vec),
                                   atol=1e-6)
    np.testing.assert_allclose(C.rim(f.normal, 2.5), round2.rim(lab, 2.5), atol=1e-6)


def test_light_angles_of_the_lab_vectors_round_to_the_spec_defaults():
    assert [round(a) for a in C.light_angles((-0.7, -0.5, 0.55))] == [-144, 33]
    assert [round(a) for a in C.light_angles((-0.8, -0.4, 0.45))] == [-153, 27]
    np.testing.assert_allclose(C.light(*C.light_angles((1, 2, 2))), np.array([1, 2, 2]) / 3, atol=1e-15)


def test_ramp_is_np_interp_over_the_stops_and_clamps():
    from effects import SUNSET, ramp

    t = np.linspace(-0.2, 1.2, 1401, dtype=np.float32)
    np.testing.assert_allclose(C.ramp(t, "sunset"), ramp(np.clip(t, 0, 1), SUNSET)[0], atol=1e-7)
    np.testing.assert_array_equal(C.ramp(np.float32([0.35, 0.6]), "sunset")[1], C.hx("#e65a3c"))


def test_recolour_is_the_identity_at_hue_0_sat_1_and_rotates_about_grey():
    rng = np.random.default_rng(0)
    c = rng.random((64, 64, 3), dtype=np.float32)
    np.testing.assert_array_equal(C.recolour(c, 0, 1), c)
    np.testing.assert_allclose(C.recolour(np.float32([1, 0, 0]), 120, 1), [0, 1, 0], atol=1e-6)
    mid = np.float32(0.4) + np.float32(0.2) * c  # stays in gamut when rotated, so the clamp does nothing
    np.testing.assert_allclose(C.recolour(mid, 77, 1).mean(-1), mid.mean(-1), atol=1e-6)  # grey level kept
    np.testing.assert_allclose(C.recolour(c, 0, 0), np.repeat(c.mean(-1, keepdims=True), 3, -1), atol=1e-7)


def test_hsv2rgb_is_matplotlib():
    from matplotlib.colors import hsv_to_rgb

    h = np.linspace(0, 0.999, 500, dtype=np.float32)
    np.testing.assert_allclose(C.hsv2rgb(h, 0.55, 0.8), hsv_to_rgb(np.stack([h, h * 0 + 0.55, h * 0 + 0.8], -1)), atol=1e-6)


# ---------------- every looks_<family>.py module ----------------
@pytest.mark.parametrize("mod", MODULES, ids=lambda m: m.__name__)
def test_module_contract(mod):
    for look, (fn, defaults, presets) in mod.LOOKS.items():
        first = next(iter(presets.values()))
        assert first == {}, f"{look}: the first preset is the default look"
        assert len(presets) >= 2
        for pid, ps in presets.items():
            assert set(ps) <= set(defaults), f"{look}/{pid}: unknown params {set(ps) - set(defaults)}"
    for name, gs in mod.GOLDENS.items():
        for stem, look, preset, overrides, *rest in gs:
            assert look in mod.LOOKS and preset in mod.LOOKS[look].presets, stem
            assert stem.startswith(f"{look}__"), stem


@pytest.mark.parametrize("mod", MODULES, ids=lambda m: m.__name__)
def test_goldens_on_a_and_b_regenerate_byte_identical(mod, fixture):
    for stem, look, preset, overrides, *rest in mod.GOLDENS.get(fixture.name, []):
        got = ef.area_down(ef.R.to8_round(mod.render(look, preset, overrides, fixture.fields(*rest),
                                                     fixture.outputs)), ef.GOLDEN_SIZE)
        want = np.asarray(Image.open(ef.APP / "fixtures" / fixture.name / "golden" / f"{stem}.png"))
        np.testing.assert_array_equal(got, want, err_msg=stem)


@pytest.mark.parametrize("mod", MODULES, ids=lambda m: m.__name__)
def test_presets_are_visibly_different(mod):
    """looks.md 6: each preset differs from the default by a mean absolute difference over 10/255 (fixture b)."""
    fx = ef.Fixture("b")
    f = fx.fields()
    for look, spec in mod.LOOKS.items():
        ids = list(spec.presets)
        base = mod.render(look, ids[0], {}, f, fx.outputs)
        for pid in ids[1:]:
            mad = np.abs(mod.render(look, pid, {}, f, fx.outputs) - base).mean() * 255
            assert mad > 10, f"{look}/{pid}: {mad:.2f}/255"


# ---------------- regression vs the lab (looks.md 5 point 2) ----------------
def gap(twin, lab):
    """(MAE, max) per channel, in 1/255."""
    d = np.abs(np.asarray(twin, np.float64) - np.asarray(lab, np.float64)).reshape(-1, 3) * 255
    return d.mean(0), d.max(0)


def test_normals_matches_round2_normal_map(fixture):
    """Measured on fixtures a and b (L0): MAE <= 5.4e-7/255, max 1.5e-5/255 (float32 renormalisation at bump 1)."""
    import round2
    from appref import looks_depth

    f = fixture.fields()
    mae, mx = gap(looks_depth.render("normals", "default", {}, f, {}),
                  round2.normal_map(SimpleNamespace(n=f.normal, mask=f.mask)))
    assert mae.max() <= 1e-5 and mx.max() <= 1e-4, (mae, mx)


@pytest.mark.parametrize("bump", [0.25, 0.5, 2.0])
def test_bump_is_the_normals_of_a_scaled_k(fixture, bump):
    """looks.md 2.2: scaling nx, ny by bump and renormalising = derive's normals with k = 500 * bump."""
    from appref.derive import NORMAL_K, normals_from_ds

    ds = fixture.fields().ds
    np.testing.assert_allclose(C.bumped(normals_from_ds(ds).astype(np.float32), bump),
                               normals_from_ds(ds, k=NORMAL_K * bump), atol=1e-6)
