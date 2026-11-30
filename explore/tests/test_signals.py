"""Signals pipeline: preprocessing maths on a tiny image, and the ONNX DA-V2 Small output vs the torch /
transformers model (independent preprocessing through the HF image processor) on the same image."""
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from appref import signals_onnx as so

ROOT = Path(__file__).resolve().parent.parent
LAB_IMAGE = ROOT / "signals" / "lab1" / "image.png"


def test_preprocess_depth_mean_std_layout():
    img = np.zeros((4, 4, 3), np.uint8)
    img[..., 0], img[..., 1], img[..., 2] = 255, 0, 128
    x = so.preprocess_depth(img, size=14)
    assert x.shape == (1, 3, 14, 14) and x.dtype == np.float32
    np.testing.assert_allclose(x[0, :, 0, 0], ((np.array([255, 0, 128]) / 255) - so.IMAGENET_MEAN) / so.IMAGENET_STD,
                               rtol=1e-5)
    # orientation: a bright top-left quadrant stays top-left (no H/W swap or flip)
    img = np.zeros((28, 28, 3), np.uint8)
    img[:14, :7] = 255
    x = so.preprocess_depth(img, size=28)[0, 0]
    assert x[2, 2] > 1 and x[2, 20] < 0 and x[20, 2] < 0


def test_preprocess_mask_size_and_range():
    img = np.full((1024, 1024, 3), 255, np.uint8)
    x = so.preprocess_mask(img)
    assert x.shape == (1, 3, 512, 512) and np.allclose(x, 1.0)
    x = so.preprocess_mask(np.zeros((600, 900, 3), np.uint8))
    assert x.shape == (1, 3, 512, 768) and np.allclose(x, -1.0)


def test_normalise_percentiles():
    d = np.linspace(0, 1, 10001, dtype=np.float32).reshape(1, -1)
    n = so.normalise(d)
    assert n.min() == 0 and n.max() == 1
    np.testing.assert_allclose(n[0, 5000], (0.5 - 0.01) / (0.995 - 0.01), rtol=1e-5)
    assert (so.normalise(np.ones((4, 4))) == 0).all()


def test_two_scale_merge_recovers_lo_when_hi_is_affine():
    rng = np.random.default_rng(0)
    from scipy.ndimage import gaussian_filter

    lo = gaussian_filter(rng.random((64, 64)), 3)
    m = so.merge_two_scale(lo, 3 * lo - 1)
    np.testing.assert_allclose(m, lo, atol=1e-9)


def _image():
    if LAB_IMAGE.exists():
        return np.asarray(Image.open(LAB_IMAGE).convert("RGB"))
    # no personal crop available: a smooth synthetic scene still exercises the whole path
    y, x = np.mgrid[0:1024, 0:1024] / 1024
    r = np.exp(-((x - 0.5) ** 2 + (y - 0.45) ** 2) / 0.05)
    return (np.dstack([r, 0.6 * r + 0.2 * x, 0.3 + 0.4 * y]) * 255).astype(np.uint8)


@pytest.fixture(scope="module")
def torch_depth():
    import torch
    from transformers import AutoImageProcessor, AutoModelForDepthEstimation

    img = _image()
    proc = AutoImageProcessor.from_pretrained(so.DA_TORCH_REPO, revision=so.DA_TORCH_REV)
    model = AutoModelForDepthEstimation.from_pretrained(so.DA_TORCH_REPO, revision=so.DA_TORCH_REV).eval()
    x = proc(images=Image.fromarray(img), return_tensors="pt")
    assert tuple(x["pixel_values"].shape[-2:]) == (518, 518)
    with torch.no_grad():
        d = model(**x).predicted_depth[0].float().numpy()
    return img, d


@pytest.mark.models
def test_preprocess_depth_equals_hf_processor():
    """Bit-level check of resize filter, channel order, H/W layout, mean/std against transformers' DPT processor
    (a correlation alone passes with BGR or without mean/std: r stays ~0.999)."""
    from transformers import AutoImageProcessor

    img = _image()
    proc = AutoImageProcessor.from_pretrained(so.DA_TORCH_REPO, revision=so.DA_TORCH_REV)
    want = proc(images=Image.fromarray(img), return_tensors="np")["pixel_values"]
    np.testing.assert_allclose(so.preprocess_depth(img), want, atol=1e-5)


@pytest.mark.models
def test_onnx_fp32_matches_torch_small(torch_depth):
    img, ref = torch_depth
    got = so.depth_raw(img, 518, "fp32")
    assert got.shape == ref.shape == (518, 518)
    r = np.corrcoef(got.ravel(), ref.ravel())[0, 1]
    assert r >= 0.99, r  # the brief's threshold; the tight check is the next line
    assert np.abs(got - ref).max() / (ref.max() - ref.min()) < 1e-3


@pytest.mark.models
def test_onnx_q8_close_to_fp32():
    img = _image()
    r = np.corrcoef(so.depth_raw(img, 518, "q8").ravel(), so.depth_raw(img, 518, "fp32").ravel())[0, 1]
    assert r >= 0.97, r


@pytest.mark.models
def test_onnx_accepts_1036():
    assert so.depth_raw(_image(), 1036, "fp32").shape == (1036, 1036)


@pytest.mark.models
def test_modnet_mask_shape():
    m = so.mask_1024(_image())
    assert m.shape == (1024, 1024) and m.dtype == np.float32


@pytest.mark.models
@pytest.mark.lab
def test_modnet_fp32_agrees_with_birefnet():
    mask_png = LAB_IMAGE.parent / "mask.png"
    if not mask_png.exists():
        pytest.skip("lab mask not present (personal data, local only)")
    ref = np.asarray(Image.open(mask_png).convert("L")) > 127
    m = so.mask_1024(_image()) > 0.5
    assert (m & ref).sum() / (m | ref).sum() >= 0.95


# ---------------- M5 tasks (engine.md 3.1) and the fixture format ----------------
def test_preprocess_edges_is_bgr_minus_mean_without_resize():
    img = np.zeros((6, 10, 3), np.uint8)
    img[..., 0], img[..., 1], img[..., 2] = 200, 100, 50  # R, G, B
    x = so.preprocess_edges(img)
    assert x.shape == (1, 3, 6, 10) and x.dtype == np.float32
    np.testing.assert_allclose(x[0, :, 0, 0], np.array([50, 100, 200]) - so.TEED_BGR_MEAN, rtol=1e-6)


def test_stretch_edges_percentiles_and_flat():
    e = np.linspace(0.44, 1.0, 10001, dtype=np.float32).reshape(1, -1)
    s = so.stretch_edges(e)
    lo, hi = np.percentile(e, [50, 99.5])
    np.testing.assert_allclose(s[0, 7000], (e[0, 7000] - lo) / (hi - lo), rtol=1e-5)
    assert s.min() == 0 and s.max() == 1 and (s[0, :5000] == 0).all()
    assert (so.stretch_edges(np.full((4, 4), 0.44, np.float32)) == 0).all()


def test_preprocess_object_sizes():
    img = np.full((64, 64, 3), 255, np.uint8)
    want = (1 - so.IMAGENET_MEAN) / so.IMAGENET_STD
    for size in (64, 32):  # as is (the 1024 export) and resized (the 512 export)
        x = so.preprocess_object(img, size)
        assert x.shape == (1, 3, size, size)
        np.testing.assert_allclose(x[0, :, 0, 0], want, rtol=1e-6)


def test_object_mask_sigmoid_and_upsample():
    logits = np.array([[-50, 0], [50, 0]], np.float32)
    m = so.to_object_mask(logits, logits=True, n=2)
    np.testing.assert_allclose(m, [[0, 0.5], [1, 0.5]], atol=1e-6)
    assert so.to_object_mask(np.zeros((8, 8)), logits=False, n=16).shape == (16, 16)


def test_features_drop_cls_row_major():
    hidden = np.arange(10 * 2, dtype=np.float32).reshape(10, 2)  # CLS + 3 x 3 patches, 2 dims
    f = so.to_features(hidden)
    assert f.shape == (3, 3, 2)
    np.testing.assert_array_equal(f[0, 1], hidden[2])
    np.testing.assert_array_equal(f[1, 0], hidden[4])


@pytest.mark.parametrize("task", list(so.OUTPUT_FILES))
def test_fixture_encoding_round_trips_within_half_a_step(task):
    rng = np.random.default_rng(1)
    shape = so.FEATURES_SHAPE if task == "features" else (16, 16)
    a = (rng.standard_normal(shape) * 3 if task == "features" else rng.random(shape)).astype(np.float32)
    got = so.decode_output(task, so.encode_output(task, a))
    assert got.dtype == np.float32 and got.shape == a.shape
    if task == "features":
        tol = np.abs(a) * 2.0 ** -11 + 2.0 ** -25  # float16: half an ulp (11-bit significand), subnormals
    else:
        tol = 0.5 / (65535 if task == "depth" else 255) + 1e-7
    assert (np.abs(got - a) <= tol).all()


def test_subject_mask_per_mode():
    out = {"depth": np.zeros((4, 4), np.float32), "mask-person": np.full((4, 4), 0.2, np.float32),
           "mask-object": np.full((4, 4), 0.7, np.float32)}
    assert (so.subject_mask(out, "person") == 0.2).all()
    assert (so.subject_mask(out, "object") == 0.7).all()
    assert (so.subject_mask(out, "scene") == 1).all()


def test_fixtures_list_their_outputs():
    for name, extra in (("a", []), ("b", []), ("c", ["mask-object"])):
        tasks = set(so.load_meta(name)["models"])
        assert tasks == {"depth", "mask-person", "edges", "features", *extra}
        for t in tasks:
            assert (so.FIXTURES / name / so.OUTPUT_FILES[t]).exists()


@pytest.mark.models
@pytest.mark.parametrize("name, task", [("a", "edges"), ("a", "features"), ("c", "mask-object")])
def test_reference_run_reproduces_committed_fixture(name, task):
    """The committed files are what TASKS computes now (pins, preprocessing and encoding unchanged)."""
    got = so.decode_output(task, so.encode_output(task, so.TASKS[task](so.load_image(name))))
    want = so.load_outputs(name)[task]
    if task == "features":
        np.testing.assert_allclose(got, want, atol=2e-3, rtol=2e-3)  # a float16 step or two
    else:
        assert np.abs(got - want).max() <= 1 / 255 + 1e-6  # one 8-bit level (CPU kernels may differ by an ulp)
