"""Derive step on synthetic arrays (effects.md section 1 and section 6 acceptance list)."""
import numpy as np
import pytest
from scipy.ndimage import gaussian_filter

from appref import derive as D

N = 128


def grid(n=N):
    y, x = np.mgrid[0:n, 0:n].astype(np.float64)
    return x, y


def disc_mask(n=N, r=0.3):
    x, y = grid(n)
    return (np.hypot(x - n / 2, y - n / 2) < r * n).astype(np.float32)


def test_blur_radius_and_reflect():
    """blur(a, s): kernel radius int(4s + 0.5), reflect borders (spec notation; scipy defaults)."""
    for s in (0.8, 1.2, 1.5, 2.5, 6, 8, 10):
        a = np.zeros(201)
        a[100] = 1
        b = D.blur(a, s)
        nz = np.nonzero(b)[0]
        assert nz[0] == 100 - int(4 * s + 0.5) and nz[-1] == 100 + int(4 * s + 0.5)
        assert b.sum() == pytest.approx(1.0)
    # reflect (d c b a | a b c d): a step at the border stays a step's mean, edge sample = its own mirrored average
    step = np.r_[np.ones(10), np.zeros(10)]
    b = D.blur(step, 1.0)
    assert b[0] == pytest.approx(gaussian_filter(step, 1.0, mode="reflect")[0])
    assert b[9] + b[10] == pytest.approx(1.0)


def test_pct_matches_numpy_linear():
    a = np.array([5.0, 1.0, 3.0, 2.0, 4.0])
    assert D.pct(a, 50) == 3.0
    assert D.pct(a, 10) == pytest.approx(1.4)
    assert D.pct(a, 99.8) == pytest.approx(4.992)


def test_rank_is_searchsorted_left():
    ref = np.array([0.1, 0.2, 0.2, 0.5])
    r = D.rank(np.array([0.0, 0.1, 0.2, 0.3, 0.5, 0.9]), ref)
    np.testing.assert_allclose(r, [0, 0, 0.25, 0.75, 0.75, 1.0])


def test_eq_monotonic_and_mixed():
    x, _ = grid()
    depth = (x / (N - 1)) ** 2
    mask = np.ones((N, N), np.float32)
    f = D.derive(np.zeros((N, N, 3), np.float32), depth, mask)
    row = f.eq[0]
    assert np.all(np.diff(row) >= 0) and 0 <= f.eq.min() and f.eq.max() <= 1
    # eq = clamp(0.7 * rank + 0.3 * ds)
    M = mask > 0.5
    expect = np.clip(0.7 * D.rank(f.ds, f.ds[M]) + 0.3 * f.ds, 0, 1)
    np.testing.assert_allclose(f.eq, expect)


def test_ds_percentiles_over_subject():
    x, _ = grid()
    depth = (x / (N - 1)).astype(np.float32)
    mask = (x < N / 2).astype(np.float32)  # subject = left half
    f = D.derive(np.zeros((N, N, 3), np.float32), depth, mask)
    lo, hi = np.percentile(depth[mask > 0.5], [2, 99.8])
    np.testing.assert_allclose(f.ds, np.clip((depth - lo) / (hi - lo), 0, 1), rtol=1e-6, atol=1e-7)
    assert f.ds[:, -1].max() == 1.0  # right half clamps


def test_normals_of_plane():
    """ds = a x + b y -> n = normalize(-k a, -k b, 1) everywhere the blur sees the plane (interior)."""
    x, y = grid()
    a, b = 0.002, -0.001
    ds = a * x + b * y
    n = D.normals_from_ds(ds)
    k = D.NORMAL_K
    e = np.array([-k * a, -k * b, 1.0])
    e /= np.linalg.norm(e)
    inner = n[10:-10, 10:-10]
    np.testing.assert_allclose(inner.reshape(-1, 3), np.broadcast_to(e, (inner[..., 0].size, 3)), atol=1e-9)
    np.testing.assert_allclose(np.linalg.norm(n, axis=2), 1.0)
    flat = D.normals_from_ds(np.full((16, 16), 0.3))
    np.testing.assert_allclose(flat[..., 2], 1.0)


def test_normals_of_bump_point_outward_y_down():
    """A bump (closer in the middle): right of centre nx > 0, below centre (y-down) ny > 0, nz > 0 everywhere."""
    x, y = grid()
    ds = np.exp(-((x - N / 2) ** 2 + (y - N / 2) ** 2) / (2 * 20.0**2))
    n = D.normals_from_ds(ds)
    c = N // 2
    assert n[c, c + 15, 0] > 0.1 and n[c, c - 15, 0] < -0.1
    assert n[c + 15, c, 1] > 0.1 and n[c - 15, c, 1] < -0.1
    assert abs(n[c, c, 0]) < 1e-6 and n[..., 2].min() > 0


def test_shade_light_direction():
    n = np.zeros((1, 2, 3))
    n[0, 0] = [0, 0, 1]
    n[0, 1] = np.array([0.5, 0.6, -0.65]) / np.linalg.norm([0.5, 0.6, -0.65])  # facing away from the light
    s = D.shade(n)
    assert s[0, 0] == pytest.approx(0.65 / np.linalg.norm([-0.5, -0.6, 0.65]))
    assert s[0, 1] == 0.0


def test_detail_unit_std_and_clamp():
    rng = np.random.default_rng(0)
    depth = gaussian_filter(rng.random((N, N)), 3).astype(np.float32)
    mask = disc_mask()
    M = mask > 0.5
    h = depth - D.blur(depth, 10)
    h /= h[M].std()
    assert h[M].std() == pytest.approx(1.0)
    # independent: scipy with explicit truncate/mode, not D.blur
    h2 = depth.astype(np.float64) - gaussian_filter(depth, 10, mode="reflect", truncate=4.0)
    h2 /= h2[M].std(ddof=0)
    want = np.clip(gaussian_filter(h2, 1.5, mode="reflect", truncate=4.0), -2.5, 2.5)
    np.testing.assert_allclose(D.detail_from_depth(depth, M), want, rtol=1e-5, atol=1e-5)
    det = D.detail_from_depth(depth, M)
    assert det.min() >= -2.5 and det.max() <= 2.5


def test_background_fields():
    rng = np.random.default_rng(1)
    depth = gaussian_filter(rng.random((N, N)), 4).astype(np.float32)
    img = rng.random((N, N, 3)).astype(np.float32)
    mask = disc_mask()
    f = D.derive(img, depth, mask)
    bg = mask < 0.5
    d = D.blur(depth, 1.2)
    np.testing.assert_allclose(f.eqBg, np.searchsorted(np.sort(d[bg]), d) / bg.sum())
    # independent formulas (effects.md 1): detBg = clamp(blur(depth - blur(depth, 8), 1.2) / std(.[bg]), -3, 3)
    g = lambda a, s: gaussian_filter(a, s, mode="reflect", truncate=4.0)
    h = g(depth.astype(np.float64) - g(depth, 8), 1.2)
    np.testing.assert_allclose(f.detBg, np.clip(h / h[bg].std(ddof=0), -3, 3), rtol=1e-5, atol=1e-5)
    # lumBg = clamp((l - p1(l[bg])) / (p99(l[bg]) - p1(l[bg]))), l = blur(lum, 2.5)
    lum = img.astype(np.float64) @ np.array([0.299, 0.587, 0.114])
    l = g(lum, 2.5)
    lo, hi = np.percentile(l[bg], 1), np.percentile(l[bg], 99)
    np.testing.assert_allclose(f.lumBg, np.clip((l - lo) / (hi - lo), 0, 1), rtol=1e-4, atol=1e-5)
    assert f.detBg.min() >= -3 and f.detBg.max() <= 3
    np.testing.assert_allclose(f.m15, D.blur(mask, 1.5))
    np.testing.assert_allclose(f.m08, D.blur(mask, 0.8))
    np.testing.assert_allclose(f.lum, img @ np.array([0.299, 0.587, 0.114], np.float32), rtol=1e-6)


def test_empty_mask_fallback_uses_whole_frame():
    x, _ = grid()
    depth = (x / (N - 1)).astype(np.float32)
    mask = np.zeros((N, N), np.float32)
    mask[:3, :3] = 1  # 9 px < 1%
    f = D.derive(np.zeros((N, N, 3), np.float32), depth, mask)
    assert f.subject_fallback and not f.background_fallback
    lo, hi = np.percentile(depth, [2, 99.8])
    np.testing.assert_allclose(f.ds, np.clip((depth - lo) / (hi - lo), 0, 1), rtol=1e-6, atol=1e-7)
    assert np.isfinite(f.detail).all() and np.isfinite(f.eq).all()
    # spec: on the subject fallback, mask = 1 for detail, m15, m08 and the depth effect's subject style
    assert (f.m15 == 1).all() and (f.m08 == 1).all() and (f.mask == 1).all()
    np.testing.assert_allclose(f.detail, D.detail_masked(depth, np.ones_like(mask)))


def test_default_detail_is_subject_only_high_pass():
    """effects.md 1 detail [browser]: w = mask > 0.5; h = w ? depth - blur(depth w, 10) / blur(w, 10) : 0;
    h /= std(h[blur(mask, 6) > 0.99]); detail = clamp(blur(h, 1.5), -2.5, 2.5). Independent scipy formula."""
    rng = np.random.default_rng(7)
    x, y = grid()
    depth = (gaussian_filter(rng.random((N, N)), 3) * 0.2 + 0.5 * (np.hypot(x - N / 2, y - N / 2) < 40)).astype(np.float32)
    mask = disc_mask(N, 0.35)
    f = D.derive(np.zeros((N, N, 3), np.float32), depth, mask)
    g = lambda a, s: gaussian_filter(a.astype(np.float64), s, mode="reflect", truncate=4.0)
    w = (mask > 0.5).astype(np.float64)
    h = np.where(w > 0, depth - g(depth * w, 10) / g(w, 10), 0)
    h /= h[g(mask, 6) > 0.99].std(ddof=0)
    np.testing.assert_allclose(f.detail, np.clip(g(h, 1.5), -2.5, 2.5), rtol=1e-4, atol=2e-4)


def test_empty_background_fallback():
    rng = np.random.default_rng(2)
    depth = rng.random((N, N)).astype(np.float32)
    f = D.derive(rng.random((N, N, 3)).astype(np.float32), depth, np.ones((N, N), np.float32))
    assert f.background_fallback
    assert (f.eqBg == 0).all() and (f.detBg == 0).all() and (f.lumBg == 0.5).all()


def test_zero_range_and_zero_std_return_zero():
    depth = np.full((N, N), 0.4, np.float32)
    img = np.full((N, N, 3), 0.5, np.float32)
    f = D.derive(img, depth, disc_mask())
    for a in (f.ds, f.detail, f.detBg, f.lumBg):
        assert np.isfinite(a).all() and (a == 0).all()
    assert np.isfinite(f.normal).all()


def test_near_zero_divisor_counts_as_zero():
    """A float32 blur leaves ulp noise (std ~1e-8) on a flat depth; that must not be blown up to +-1 detail."""
    rng = np.random.default_rng(4)
    depth = (np.full((N, N), 0.4) + rng.normal(0, 1e-9, (N, N))).astype(np.float64)
    f = D.derive(np.full((N, N, 3), 0.5), depth, disc_mask())
    assert np.abs(f.detail).max() == 0 and np.abs(f.detBg).max() == 0 and (f.ds == 0).all()
    assert D.safe_div(np.ones(3), 1e-7).tolist() == [0, 0, 0] and D.safe_div(np.ones(1), 2.0)[0] == 0.5


def test_quantise_matches_fixture_encoding():
    d, m = D.quantise(np.array([0.0, 0.5, 1.0, 1 / 131070]), np.array([0.0, 0.5, 1.0, 0.002]))
    np.testing.assert_allclose(d * 65535, [0, 32768, 65535, 0])  # round, not floor: 32767.5 -> 32768
    np.testing.assert_allclose(m * 255, [0, 128, 255, 1], atol=1e-4)


def test_as_float32_matches_textures():
    rng = np.random.default_rng(3)
    f = D.derive(rng.random((32, 32, 3)), rng.random((32, 32)), disc_mask(32)).as_float32()
    for name in ("depth", "eq", "m15", "m08", "detail", "eqBg", "detBg", "lumBg", "normal"):
        assert getattr(f, name).dtype == np.float32


def test_lum_n_is_the_labs_bayer_hd_stretch():
    """T3's lumN (engine.md 4.1) over the whole image, mask ignored: the lab's float32 formula to float32 rounding;
    a flat photo gives 0."""
    rng = np.random.default_rng(5)
    img = (rng.random((32, 32, 3)) * 255).astype(np.uint8)
    f = D.derive(img, rng.random((32, 32)), np.zeros((32, 32), np.float32))
    lum = img.astype(np.float32) / 255 @ D.LUM_W
    lab = np.clip((lum - np.percentile(lum, 2)) / (np.ptp(lum) + 1e-6), 0, 1)  # round2.bayer_hd's `ln`
    np.testing.assert_allclose(f.lumN, lab, rtol=0, atol=3e-7)
    flat = D.derive(np.full((32, 32, 3), 128, np.uint8), rng.random((32, 32)), disc_mask(32))
    assert (flat.lumN == 0).all()
