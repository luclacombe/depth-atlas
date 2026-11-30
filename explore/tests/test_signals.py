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
