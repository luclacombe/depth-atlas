"""Field groups relief, tone, fourier (engine.md 4.2): exactness rules and regression vs the lab on fixture a."""
from pathlib import Path

import numpy as np
import pytest
from PIL import Image
from scipy.ndimage import gaussian_filter

from appref import fourier as F
from appref.derive import derive

FIXTURE = Path(__file__).resolve().parents[2] / "app" / "fixtures" / "a"


def smooth(n=64, seed=0):
    """On a 2^-10 grid, so adding 0.25 or scaling by 4 is exact in float32."""
    rng = np.random.default_rng(seed)
    return (np.round(gaussian_filter(rng.random((n, n)), 2) * 1024) / 1024).astype(np.float32)


@pytest.fixture(scope="module")
def fx():
    im = np.asarray(Image.open(FIXTURE / "image.png").convert("RGB"))
    d = (np.fromfile(FIXTURE / "depth.u16", "<u2").reshape(1024, 1024) / 65535).astype(np.float32)
    m = (np.fromfile(FIXTURE / "mask.u8", np.uint8).reshape(1024, 1024) / 255).astype(np.float32)
    f = derive(im, d, m).as_float32()

    class S:  # the lab's signals object, on the browser's fields
        lum, eq, n, mask, ds = f.lum, f.eq, f.normal, f.mask, f.ds

    return f, S


def test_spectrum_ignores_the_mean():
    """DC is exactly 0, so adding a constant changes nothing (the lab's mean subtraction, without its residue)."""
    a = smooth()
    np.testing.assert_allclose(F.spectrum(a + np.float32(0.25)), F.spectrum(a), atol=1e-12)
    assert F.spectrum(a)[0, 0] == 0


def test_phase_only_is_scale_invariant_and_flat_is_zero():
    a = smooth()
    np.testing.assert_allclose(F.phase_only(F.spectrum(a * 4)), F.phase_only(F.spectrum(a)), atol=1e-12)
    flat = np.full((64, 64), 0.4, np.float32)
    assert not F.spectrum(flat).any()
    assert not F.phase_only(F.spectrum(flat)).any()


def test_flat_fields_are_finite():
    flat = np.full((64, 64), 0.4, np.float32)
    f0, f1 = F.fourier(flat, flat, flat)
    assert np.isfinite(f0).all() and np.isfinite(f1).all()
    assert not f0.any() and (f1[..., :3] == 0.5).all() and not f1[..., 3].any()
    mask = np.zeros((64, 64), np.float32)
    assert np.isfinite(F.relief(flat, flat, mask)).all()  # no subject: zero std, the detail term is 0


def test_spectrum_view():
    """Zero frequency at the centre (0: DC is removed), scaled to a max of 1, point-symmetric about the centre
    (the spectrum of a real image is Hermitian, so |F(-k)| = |F(k)|)."""
    s = F.spectrum_view(F.spectrum(smooth()))
    assert s[32, 32] == 0 and s.max() == 1 and s.min() >= 0
    np.testing.assert_allclose(s[1:, 1:], s[1:, 1:][::-1, ::-1], atol=1e-12)


def test_clip_limit_is_at_least_one():
    """cv2 raises the 16-bit clip limit to 1: at 1024 px, clip 2.0 and 2.5 both give limit 1, unlike clip 0."""
    rng = np.random.default_rng(1)
    u = (rng.integers(0, 256, (1024, 1024)) * 200).astype(np.uint16)
    assert (F.clahe16(u, 2.0) == F.clahe16(u, 2.5)).all()
    assert (F.clahe16(u, 2.0) != F.clahe16(u, 0.0)).any()


def test_fourier_matches_the_lab(fx):
    """round2's fourier_rgb, fourier_swap and fourier_bandpass from our channels (gamma and colouring re-applied).
    Swap and band-pass agree to rounding. Phase-only differs only by the lab's DC residue (+-1 / N^2 per pixel)."""
    import round2
    from effects import SUNSET, ramp

    f, s = fx
    f0, f1 = F.fourier(f.lum, f.eq, f.normal[..., 0])
    lab = round2.fourier_rgb(s)
    for i in range(3):
        assert np.abs(f0[..., i] ** 0.55 - lab[..., i]).mean() < 2e-3
    assert np.abs(ramp(f0[..., 3], SUNSET) - round2.fourier_swap(s)).max() < 1e-5
    ours = f1[..., 1][..., None] * ramp(s.eq * 0.8 + 0.2, SUNSET) * 1.2
    assert np.abs(ours - round2.fourier_bandpass(s)).max() < 1e-5


def test_tone_matches_the_lab(fx):
    import round3

    f, _ = fx
    t, tb = F.tone(f.lum)
    assert (t == round3._clahe01(gaussian_filter(f.lum, 1.0)).astype(np.float32)).all()
    np.testing.assert_array_equal(tb, gaussian_filter(t, 1.0))


def test_relief_matches_the_lab(fx):
    """The same recipe as the lab's relief_depth; the browser derives the normals again from its float32 ds."""
    import round2

    f, s = fx
    diff = np.abs(F.relief(f.ds, f.eq, f.mask) - round2.relief_depth(s))
    print(f"relief vs lab: MAE {diff.mean():.4f}, subject MAE {diff[f.mask > 0.5].mean():.4f}")
    assert diff[f.mask > 0.5].mean() < 1e-3  # measured 3.6e-4
