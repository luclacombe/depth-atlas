"""DINO field group (engine.md 4.2): the twin vs the lab recipe, the sign rule, patch selection and the zero rule."""
import cv2
import numpy as np
import pytest

from appref import dino as D
from appref.vectors_dino import synthetic_inputs


def test_sign_rule_makes_largest_entry_positive():
    V = np.array([[0.1, -0.9], [-0.8, 0.3], [0.2, 0.3]])
    W = D.sign_rule(V)
    np.testing.assert_array_equal(W[:, 0], -V[:, 0])
    np.testing.assert_array_equal(W[:, 1], -V[:, 1])
    assert np.all(W[np.argmax(np.abs(W), 0), [0, 1]] > 0)


def test_principal_axes_match_svd():
    rng = np.random.default_rng(0)
    X = (rng.standard_normal((200, 12)) @ rng.standard_normal((12, 12))).astype(np.float32)
    sel = rng.random(200) > 0.2
    mu, V, var = D.principal_axes(X, sel, 6)
    Xs = X[sel].astype(np.float64)
    _, s, Vt = np.linalg.svd(Xs - Xs.mean(0), full_matrices=False)
    np.testing.assert_allclose(np.abs(np.sum(Vt[:6].T * V, 0)), 1, atol=1e-9)
    np.testing.assert_allclose(var, s[:6] ** 2 / (sel.sum() - 1), rtol=1e-9)
    assert np.all(np.diff(var) <= 0)


def test_patch_selection_falls_back_to_all():
    mask = np.zeros((64, 64), np.float32)
    mask[:14, :14] = 1  # about 4 of 81 patches
    assert D.patch_selection(mask, 9).all()
    mask[:40, :40] = 1
    sel = D.patch_selection(mask, 9)
    assert 7 <= sel.sum() < 81


def lab_dino(lum, mask, feats, k=6):
    """m4_looks.dino_fields + round2.S.dino_rgb, inline (float32 SVD), with the twin's sign rule on top."""
    g = feats.shape[0]
    m = cv2.resize(mask, (g, g), interpolation=cv2.INTER_AREA).reshape(-1) > 0.5
    X = feats.reshape(-1, feats.shape[-1]).astype(np.float32)
    if m.sum() < k + 1:
        m[:] = True
    mu = X[m].mean(0)
    _, _, Vt = np.linalg.svd(X[m] - mu, full_matrices=False)
    P = D.sign_rule(Vt[:k].T)
    c = ((X - mu) @ P).reshape(g, g, k).astype(np.float32)
    n = lum.shape[0]
    up = np.dstack([cv2.resize(c[..., i], (n, n), interpolation=cv2.INTER_CUBIC) for i in range(k)])
    gd = np.dstack([D.guided(lum, up[..., i]) for i in range(k)])
    M = mask > 0.5
    norm = lambda a: np.clip((a - np.percentile(a[M], [2, 98], 0)[0]) / np.ptp(np.percentile(a[M], [2, 98], 0), 0),
                             0, 1)
    return norm(gd[..., :3]), norm(up[..., :3])


def test_group_matches_lab_recipe():
    lum, eq, mask, feats = synthetic_inputs()
    out = D.dino_group(lum, eq, mask, feats)
    g, r = lab_dino(lum, mask, feats.astype(np.float32))
    np.testing.assert_allclose(out["uD0"][..., :3], g, atol=1e-4)
    np.testing.assert_allclose(out["uD1"][..., :3], r, atol=1e-4)


def test_guided_is_the_labs():
    import round2  # the lab module (imports torch)

    rng = np.random.default_rng(1)
    I = rng.random((40, 40)).astype(np.float32)
    p = rng.random((40, 40)).astype(np.float32)
    np.testing.assert_array_equal(D.guided(I, p), round2.guided(I, p))


def test_non_finite_features_are_refused():
    lum, eq, mask, feats = synthetic_inputs()
    feats = feats.copy()
    feats[0, 0, 0] = np.inf
    with pytest.raises(ValueError, match="not finite"):
        D.dino_group(lum, eq, mask, feats)


def test_flat_features_give_zeros():
    lum, eq, mask, _ = synthetic_inputs()
    out = D.dino_group(lum, eq, mask, np.full((9, 9, 16), 0.25, np.float16))
    assert np.all(out["uD0"][..., :3] == 0) and np.all(out["uD1"][..., :3] == 0)
    assert np.all(out["uBlocks"][..., :3] == 0) and np.isfinite(out["uD1"]).all()


def test_shapes():
    lum, eq, mask, feats = synthetic_inputs()
    out = D.dino_group(lum, eq, mask, feats)
    assert out["uD0"].shape == (64, 64, 4) and out["uD1"].shape == (64, 64, 4)
    assert out["uBlocks"].shape == (D.BLOCKS, D.BLOCKS, 4)
    assert all(out[k].dtype == np.float32 for k in ("uD0", "uD1", "uBlocks"))
