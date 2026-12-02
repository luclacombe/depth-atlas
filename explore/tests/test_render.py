"""Renderer tests: port regression against the lab code, sampling conventions, params.

The lab regression injects the lab's own fields (DA-V2 Large two-scale depth, BiRefNet mask, Marigold-based detail,
normals and background detail) and switches field upsampling to bicubic, so any difference is a porting error.
"""
from pathlib import Path

import cv2
import numpy as np
import pytest
from scipy.ndimage import gaussian_filter

from appref import render as R
from appref.derive import derive

SIGNALS = Path(__file__).resolve().parent.parent / "signals"
PHOTOS = ["lab1", "lab2", "lab3"]


# ---------------- lab regression ----------------
def lab_fields(s, eps):
    """The lab's fields for a round2.S, through appref.derive with Marigold-based detail / normals / detBg injected."""
    from round2 import integrate_normals
    from round3 import relief_detail

    detail = np.clip(gaussian_filter(relief_detail(s), 1.5), -2.5, 2.5)  # round3._moire_fields
    Z = integrate_normals(s.n)  # topo_variants.scene_lines
    bgm = s.mask < 0.5
    det_bg = gaussian_filter(Z - gaussian_filter(Z, 8), 1.2)
    det_bg /= det_bg[bgm].std() + 1e-8
    return derive(s.img, s.depth, s.mask, detail=detail, normal=s.n, det_bg=det_bg, eps=eps)


@pytest.fixture(scope="module", params=PHOTOS)
def lab(request):
    d = SIGNALS / request.param
    if not (d / "depth_hd.npy").exists():
        pytest.skip(f"lab signals for {request.param} not present (personal data, local only)")
    from round2 import S

    s = S(d)
    return s, lab_fields(s, 1e-8), lab_fields(s, 0.0)


def _lab_call(fn, s):
    """topo_variants.scene_lines caches per id(s); CPython reuses ids of freed objects, so a later photo can get an
    earlier photo's background lines (a lab bug). Clear the cache before every lab call."""
    import topo_variants

    topo_variants._bg_cache.clear()
    return fn(s)


def _looks():
    import bands_muted
    import moire4
    import topo_variants

    return [
        ("moire", "sunset", "cubic", moire4.sunset),
        ("bands", "muted", "cubic", bands_muted.V["a_canvas_brick_lines"]),
        ("topo", "mono", None, topo_variants.gh_mono),
        ("moire", "mono", "cubic", moire4.gh_mono),
        ("moire", "accent", "cubic", moire4.gh_accent),
        ("topo", "accent", None, topo_variants.gh_accent),
        ("moire", "radial", "cubic", moire4.radial),
        ("moire", "rgb", "cubic", moire4.rgb),
        ("moire", "dots", "cubic", moire4.dots),
        ("moire", "woven", "cubic", moire4.woven),
    ]


IDS = ["moire_sunset", "bands_muted", "topo_mono", "moire_mono", "moire_accent", "topo_accent", "moire_radial",
       "moire_rgb", "moire_dots", "moire_woven"]
RADIAL = IDS.index("moire_radial")


def _lab_radial_ink(f, p):
    """moire4.radial's 2-stop ramp, exactly as the lab builds it."""
    from effects import ramp

    return ramp(f.eq, [(0, (246, 215, 122)), (1, (255, 245, 225))])


@pytest.mark.lab
@pytest.mark.parametrize("i", range(len(IDS)), ids=IDS)
def test_port_matches_lab_exactly(lab, i, monkeypatch):
    """Same divisor epsilon as the lab (x / (range + 1e-8)): identical pixels. Radial: the preset's 3-stop hex ramp
    is the lab's 2-stop ramp only to 0.5/255 (test_radial_preset_ink), so here the lab's own ramp is swapped in to
    check the pattern bit for bit."""
    s, f_lab, _ = lab
    effect, preset, interp, lab_fn = _looks()[i]
    if i == RADIAL:
        monkeypatch.setattr(R, "_ink", _lab_radial_ink)
    want = _lab_call(lab_fn, s)
    got = R.render(effect, f_lab, preset, interp=interp or "linear", grating="sin")
    assert np.abs(got - want).max() <= 1e-9
    assert (R.to8(got) == R.to8(want)).all()


@pytest.mark.lab
def test_radial_preset_ink_is_the_lab_ramp(lab):
    """The radial preset (#f6d77a, #fbe6ae, #fff5e1, mid 0.5) reproduces the lab's #f6d77a -> #fff5e1 ramp to
    within half a level: ink1 is the ramp's midpoint (250.5, 230, 173.5) rounded to hex."""
    s, f_lab, _ = lab
    want = _lab_call(_looks()[RADIAL][3], s)
    got = R.render("moire", f_lab, "radial", interp="cubic", grating="sin")
    assert np.abs(got - want).max() <= 0.5 / 255 + 1e-6
    assert np.abs(R.to8(got).astype(int) - R.to8(want)).max() <= 1


@pytest.mark.lab
@pytest.mark.parametrize("i", range(len(IDS)), ids=IDS)
def test_port_with_spec_division_rule(lab, i):
    """Spec rule (zero divisor -> 0, no epsilon) moves ds by ~1e-8 relative. That flips a handful of moire
    sub-samples that sit exactly on a sin() = 0 threshold (each flip = 1/4 pixel coverage); everything else is
    within 1/255."""
    s, _, f_spec = lab
    effect, preset, interp, lab_fn = _looks()[i]
    d = np.abs(R.render(effect, f_spec, preset, interp=interp or "linear", grating="sin") - _lab_call(lab_fn, s)).max(axis=2)
    assert (d > 1 / 255).sum() <= 20  # of 1,048,576 pixels
    assert np.percentile(d, 99.99) <= 1 / 255


# ---------------- sampling conventions ----------------
def test_cv2_linear_upsample_is_bilinear_at_minus_quarter():
    """effects.md 2: cv2.resize INTER_LINEAR 2x puts sub-sample X = i + s at texel coordinate X - 0.25, clamped at
    the edges. This is the formula the shader implements with four texelFetch reads."""
    rng = np.random.default_rng(0)
    n = 37
    a = rng.random((n, n)).astype(np.float32)
    got = cv2.resize(a, (2 * n, 2 * n), interpolation=cv2.INTER_LINEAR)
    X = np.arange(2 * n) / 2
    t = np.clip(X - 0.25, 0, n - 1)
    i0 = np.floor(t).astype(int)
    i1 = np.minimum(i0 + 1, n - 1)
    w = t - i0
    rows = a[i0] * (1 - w)[:, None] + a[i1] * w[:, None]
    want = rows[:, i0] * (1 - w)[None] + rows[:, i1] * w[None]
    np.testing.assert_allclose(got, want, atol=2e-6)


def test_subgrid_and_area_down():
    X, Y = R.subgrid(4)
    assert X[0, :4].tolist() == [0, 0.5, 1, 1.5] and Y[:4, 0].tolist() == [0, 0.5, 1, 1.5]  # y-down rows
    a = np.arange(64, dtype=np.float32).reshape(8, 8)
    np.testing.assert_allclose(R.down(a), a.reshape(4, 2, 4, 2).mean((1, 3)))


def test_grating_known_phase():
    """Coordinate test: with F = 0 and tilt 0 both gratings are sin(2 pi Y / lam) > 0, so coverage of a row of
    pixels is known exactly (thin grating at a known phase, effects.md 5)."""
    n, lam = 16, 4.0
    X, Y = R.subgrid(n)
    cov = R.down(R._grating(X, Y, np.zeros_like(X), lam, tilt=0.0))
    # row j covers sub-rows Y = j, j + 0.5: sin(2 pi Y / 4) > 0 exactly for Y mod 4 in (0, 2) (open interval:
    # Y = 0 and Y = 2 are on the boundary, where float64 sin would give +-1e-16)
    want = np.array([np.mean([0 < y % lam < lam / 2 for y in (j, j + 0.5)]) for j in range(n)])
    np.testing.assert_allclose(cov, np.broadcast_to(want[:, None], cov.shape))
    assert want[:4].tolist() == [0.5, 1.0, 0.0, 0.0]  # the browser's coordinate test checks the same rows


def test_fract_grating_decides_exact_boundaries_exactly():
    """lam = 5: sub-rows Y = 2.5k sit exactly on carrier boundaries. The spec test (0 < frac < 0.5) says False there,
    as exact arithmetic does; float64 sin gives a pseudo-random sign. Elsewhere both tests agree."""
    n = 64
    X, Y = R.subgrid(n)
    F = np.zeros_like(X)
    g = R._grating(X, Y, F, 5.0, tilt=0.0)
    on = (np.mod(Y, 2.5) == 0)
    assert not g[on].any()
    g_sin = R._grating(X, Y, F, 5.0, tilt=0.0, test="sin")
    assert (g[~on] == g_sin[~on]).all()
    assert (g[on] != g_sin[on]).any()  # the lab's sin really is random there


def test_lines_major_uses_round_half_even():
    """At an exact .5, lines() picks the major by round-half-even (numpy), i.e. GLSL roundEven: 4.5 -> 4 (minor),
    5.5 -> 6 (minor) but 9.5 -> 10 (major) and 10.5 -> 10 (major). floor(v + 0.5) would make 4.5 -> 5 major."""
    v = np.array([[4.5, 5.5, 9.5, 10.5]] * 3)
    v = v + np.array([[0.0], [0.0], [0.0]])
    slope = np.array([[0.0, 0.0, 0.0, 0.0]])
    L_maj = R.lines(v + slope, width=1e4, major_every=5, minor=0.0, steep=1e9)
    L_all = R.lines(v + slope, width=1e4, major_every=0, steep=1e9)
    assert (L_all[1] > 0).all()  # wide lines: every sample is "on" a line
    assert (L_maj[1] > 0).tolist() == [False, False, True, True]


# ---------------- params ----------------
SPEC_TABLES = {  # effects.md 4.2-4.4, copied from the spec
    ("bands", "muted"): dict(n=60, cols=["#d6be88", "#9a4e3c", "#0d1117"], bg="#0d1117", bgInk="#8f5240", bgAlpha=0.8),
    ("bands", "butter_brick"): dict(n=60, cols=["#f6d77a", "#b5452f", "#0d1117"], bg="#0d1117", bgInk="#7d8590",
                                    bgAlpha=0.45),
    ("bands", "sunset_cycle"): dict(n=64, cols=["#0d1117", "#c2366e", "#ff8a3d", "#ffe6c2"], bg="#0d1117",
                                    bgInk="#7d8590", bgAlpha=0.45),
    ("bands", "coral"): dict(n=60, cols=["#ff6f59", "#0d1117"], bg="#0d1117", bgInk="#7d8590", bgAlpha=0.45),
}


@pytest.mark.parametrize("key", list(SPEC_TABLES), ids=[k[1] for k in SPEC_TABLES])
def test_bands_presets_match_spec_table(key):
    _, defaults, presets = R.EFFECTS[key[0]]
    p = R.params_for(defaults, presets, key[1])
    want = SPEC_TABLES[key]
    assert p["n"] == want["n"] and [p[f"c{i + 1}"] for i in range(p["k"])] == want["cols"]
    assert (p["bg"], p["bgInk"], p["bgAlpha"]) == (want["bg"], want["bgInk"], want["bgAlpha"])


def test_golden_uses_quantised_float32_fields():
    rng = np.random.default_rng(5)
    from scipy.ndimage import gaussian_filter as G

    depth = G(rng.random((64, 64)), 4)
    depth = (depth - depth.min()) / (depth.max() - depth.min())
    mask = (G(rng.random((64, 64)), 6) > 0.5).astype(np.float32)
    img = rng.random((64, 64, 3)).astype(np.float32)
    a = R.golden(img, depth, mask, "moire", "sunset", size=32)
    b = R.golden(img, np.round(depth * 65535) / 65535, np.round(mask * 255) / 255, "moire", "sunset", size=32)
    assert a.dtype == np.uint8 and a.shape == (32, 32, 3) and (a == b).all()



MOIRE_TABLE = {  # effects.md 4.2 preset table: style, inks (mode), other
    "sunset": dict(style="classic", inkMode="ramp", ink0="#c2366e", ink1="#ff8a3d", ink2="#ffe6c2", inkMid=0.5),
    "mono": dict(style="classic", inkMode="solid", ink0="#e6edf3"),
    "accent": dict(style="classic", inkMode="ramp", ink0="#58a6ff", ink1="#bc8cff", ink2="#f778ba", inkMid=0.55),
    "radial": dict(style="radial", inkMode="ramp", ink0="#f6d77a", ink1="#fbe6ae", ink2="#fff5e1", inkMid=0.5),
    "rgb": dict(style="rgb", lam=5.0),
    "dots": dict(style="dots", ink0="#f0883e", lam=7.0),
    "woven": dict(style="woven", ink0="#f6d77a", ink1="#58a6ff", lam=6.0),
}


@pytest.mark.parametrize("preset", list(MOIRE_TABLE))
def test_moire_presets_match_spec_table(preset):
    p = R.params_for(R.MOIRE_DEFAULTS, R.MOIRE_PRESETS, preset)
    assert {k: p[k] for k in MOIRE_TABLE[preset]} == MOIRE_TABLE[preset]


def test_grating_angles_are_exact_on_the_axes():
    """Spec path: 90 deg is exactly (cos, sin) = (0, 1), as in the shader; the lab regression keeps np.cos."""
    assert R.cos_sin(np.pi / 2) == (0.0, 1.0) and R.cos_sin(0.0) == (1.0, 0.0)
    assert R.cos_sin(np.pi / 2, "sin")[0] != 0.0
    assert np.cos(np.pi / 3) != 0.5 and R.cos_sin(np.pi / 3) == (0.5, np.sin(np.pi / 3))  # multiples of 1/2 too
    assert R.cos_sin(2 * np.pi / 3) == (-0.5, np.sin(2 * np.pi / 3))
    assert R.cos_sin(np.pi / 4) == (np.cos(np.pi / 4), np.sin(np.pi / 4))
    # woven's vertical grating with F = 0, tilt 0 depends only on X, and X = 3k (lam 6) is decided exactly (off)
    n = 24
    X, Y = R.subgrid(n)
    g = R._grating(X, Y, np.zeros_like(X), 6.0, np.pi / 2, tilt=0.0)
    assert (g == g[:1]).all()
    assert g[0, ::2][:6].tolist() == [0, 1, 1, 0, 0, 0]  # X = 0, 1, 2 | 3, 4, 5: 0 < X mod 6 < 3


def test_presets_resolve_and_unported_styles_raise():
    for name, (_, defaults, presets) in R.EFFECTS.items():
        assert next(iter(presets.values())) == {}  # presets[0] is the default look
        for pid in presets:
            p = R.params_for(defaults, presets, pid)
            assert set(p) == set(defaults)
    f = derive(np.zeros((32, 32, 3), np.float32), np.random.default_rng(0).random((32, 32)), np.ones((32, 32)))
    with pytest.raises(NotImplementedError):
        R.render("moire", f, overrides=dict(style="nope"))
    assert sum(len(presets) for _, _, presets in R.EFFECTS.values()) == 19  # v0's 16, topo's sunset (L2), moiré fringes and fringes-accent (L5)
    for eff, (_, _, presets) in R.EFFECTS.items():
        for pre in presets:
            out = R.render(eff, f, pre)
            assert out.shape == (32, 32, 3) and np.isfinite(out).all() and out.min() >= 0 and out.max() <= 1 + 1e-9
