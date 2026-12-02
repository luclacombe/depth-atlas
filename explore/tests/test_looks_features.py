"""Features family (docs/spec/looks.md 3.5, unit L4): the DINO looks' regression against the lab (looks.md 5 point 2).

The lab side is `m4_looks.dino_fields` (the browser DINO recipe) and the lab look functions of round2.py, run on the
same fixture fields and features as the twin. The lab's float32 SVD gives each principal axis an arbitrary sign; the
twin fixes it by the sign rule of engine.md 4.2, so the test applies the same rule to the lab's axes (a flipped
sign is a flipped colour channel, not a difference between the recipes).

dino-blocks is exempt (components 3 to 5 have close eigenvalues, so the lab's SVD can rotate them differently from the
twin's eigensolver); its parity against the shader holds it exactly. test_looks.py checks the module contract, the
goldens and the presets.
"""
import sys
from pathlib import Path

import numpy as np
import pytest

from appref import dino as D
from appref import looks_common as C
from appref import looks_features as F

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import export_fixtures as ef  # noqa: E402


@pytest.fixture(scope="module", params=["a", "b"])
def fixture(request):
    return ef.Fixture(request.param)


def lab_scene(fixture, monkeypatch):
    """round2's S for the fixture, its DINO fields from m4_looks.dino_fields on the fixture's features."""
    import m4_looks
    import round2

    f = fixture.fields()
    feats = np.asarray(fixture.outputs["features"], np.float32)
    real_svd = np.linalg.svd

    def svd_with_sign_rule(a, *args, **kw):
        u, s, vt = real_svd(a, *args, **kw)
        return u, s, D.sign_rule(vt.T).T

    with monkeypatch.context() as m:
        m.setattr(m4_looks, "load", lambda ph, key, field: feats)
        m.setattr(np.linalg, "svd", svd_with_sign_rule)
        gd, up = m4_looks.dino_fields("fixture", "features", f.mask, f.lum)
    s = object.__new__(round2.S)  # round2.S reads files in __init__; the looks only need these
    s.mask, s.n, s.eq, s.lum, s._dino = f.mask, f.normal, f.eq, f.lum, (gd, up)
    return f, s


def gap(twin, lab):
    """(MAE, max) per channel, in 1/255."""
    d = np.abs(np.asarray(twin, np.float64) - np.asarray(lab, np.float64)).reshape(-1, 3) * 255
    return d.mean(0), d.max(0)


# look id -> (lab function in round2.py, MAE and max tolerance in 1/255), at the lab's defaults. The tolerances are
# the measured gaps with headroom; dino-topo's max is one pixel on a contour line, where a float32 rounding of the
# blur moves the line by a few levels (looks.md allows 4).
LAB = {"dino": ("dino_hd", 1e-3, 1e-2),
       "dino-clay": ("clay_dino", 1e-3, 1e-2), "dino-moire": ("dino_moire", 3e-3, 0.05),
       "dino-topo": ("dino_topo", 0.01, 4.0)}


@pytest.mark.parametrize("look", LAB)
def test_look_matches_the_lab(fixture, monkeypatch, look):
    """Measured on fixtures a and b (L4, recorded in the PR) and held to LAB's tolerances."""
    import round2

    f, s = lab_scene(fixture, monkeypatch)
    name, mae_max, max_max = LAB[look]
    lab = getattr(round2, name)(s)
    exact = {}
    if look == "dino-clay":  # the lab's light vector as float angles, not the rounded defaults (looks.md 5 point 2)
        exact = dict(zip(("az", "el"), C.light_angles((-0.7, -0.5, 0.55))))
    twin = F.render(look, "default", exact, f, fixture.outputs)
    mae, mx = gap(twin, lab)
    print(f"{look}: MAE {mae.max():.5f}/255, max {mx.max():.4f}/255")
    assert mae.max() <= mae_max and mx.max() <= max_max, (mae, mx)


def test_group_is_cached_per_fields_object(fixture):
    f = fixture.fields()
    assert F.group(f, fixture.outputs) is F.group(f, fixture.outputs)


def test_patches_are_flat_tiles_of_the_fixture_grid_and_the_shader_holds_the_same_grid(fixture):
    """dino-patches has no lab look: every tile of the features grid is one colour, and the shader's constant G
    (it cannot see the tensor's shape) equals the fixtures' grid."""
    import re

    g = fixture.outputs["features"].shape[0]
    shader = (ROOT / "app/src/effects/shaders/dino-patches.frag.glsl").read_text()
    assert int(re.search(r"const int G = (\d+);", shader).group(1)) == g
    f = fixture.fields()
    img = F.render("dino-patches", "default", {}, f, fixture.outputs)
    tile = np.arange(f.size) * g // f.size
    for i in (0, 1, g // 2, g - 1):  # a few tiles: one value inside, whatever the mask
        for j in (0, g // 2, g - 1):
            block = img[np.ix_(tile == j, tile == i)]
            m = f.mask[np.ix_(tile == j, tile == i)]
            inside = block[m == 1]
            if len(inside):
                assert (inside == inside[0]).all(), (i, j)


def test_blocks_hold_one_colour_per_21_pixel_cell():
    """The nearest-neighbour index of cv2.resize (INTER_NEAREST, 48 -> 1024) is floor(X * 3 / 64)."""
    import cv2

    ramp = np.arange(D.BLOCKS, dtype=np.float32)[None, :].repeat(D.BLOCKS, 0)
    want = cv2.resize(ramp, (1024, 1024), interpolation=cv2.INTER_NEAREST)[0]
    np.testing.assert_array_equal(np.arange(1024) * D.BLOCKS // 1024, want.astype(int))
    np.testing.assert_array_equal(np.arange(1024) * 3 // 64, want.astype(int))


def test_moire_phase_through_fract_equals_the_plain_sine():
    """The shader takes sin(2 pi fract(t)); it is the lab's sin(2 pi t) up to the float32 rounding of t."""
    t = np.random.default_rng(0).uniform(0, 400, 10000).astype(np.float32)
    plain = np.sin(np.float64(2 * np.pi) * t.astype(np.float64))
    fract = np.sin(np.float32(2 * np.pi) * (t - np.floor(t)))
    np.testing.assert_allclose(fract, plain, atol=2e-6)


def test_recolour_params_move_the_colours(fixture):
    """Hue and saturation reach every features look (the goldens run them away from the identity on two looks)."""
    f = fixture.fields()
    for look in F.LOOKS:
        base = F.render(look, "default", {}, f, fixture.outputs)
        for ov in ({"hue": 90}, {"saturation": 0.4}):
            assert np.abs(F.render(look, "default", ov, f, fixture.outputs) - base).mean() * 255 > 1, (look, ov)
