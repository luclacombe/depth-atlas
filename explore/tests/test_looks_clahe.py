"""CLAHE looks (docs/spec/looks.md 3.7): moire-engraved and topo-engraving against the lab, moire `fringes` against
moire4.fringes, and what the tone group does to each look. The module contract, goldens and preset differences of every
looks_<family>.py are checked in test_looks.py.

The lab functions run on the fixture's own fields: the lab's phase field and background lines are swapped for the twin's
(derive's, already held to the lab by test_render.py), and the lab's upsampling is bicubic, so what is compared is each
look's own recipe, `lum01` (the tone group) included.
"""
from dataclasses import replace
from types import SimpleNamespace

import numpy as np
import pytest

from appref import looks_clahe
from appref import render as R
from test_looks import ef


@pytest.fixture(scope="module", params=["a", "b"])
def fields(request):
    return ef.Fixture(request.param).fields()


def lab_stand_in(f):
    """What moire4.engraved / topo_variants.engraving read off the lab's S: lum, eq and mask."""
    return SimpleNamespace(lum=f.lum, eq=f.eq, mask=f.mask)


def err(twin, lab):
    """Per pixel max over channels, in 1/255."""
    return (np.abs(np.asarray(twin, np.float64) - np.asarray(lab, np.float64)) * 255).max(-1)


def test_moire_engraved_matches_moire4_engraved(fields, monkeypatch):
    """Measured on fixtures a and b (L5): MAE 7e-4 and 5e-4 per 255; 19 and 12 pixels differ by more than 8/255, by
    55/255 at most. One sub-sample flips at a threshold (the lab takes fract in float32, the twin in float64), and
    one of four sub-samples is 0.25 of the ink contrast. The spec's max of 4/255 cannot hold for a hard threshold."""
    import moire4

    f = fields
    phase = R.moire_phase(f, R.MOIRE_DEFAULTS)
    monkeypatch.setattr(moire4, "field", lambda s: (f.m15, phase))
    monkeypatch.setattr(looks_clahe, "INTERP", "cubic")
    e = err(looks_clahe.render("moire-engraved", "default", {}, f, {}), moire4.engraved(lab_stand_in(f)))
    assert e.mean() <= 2e-3 and e.max() <= 64 and (e > 4).sum() <= 50, (e.mean(), e.max(), (e > 4).sum())


def test_topo_engraving_matches_topo_variants_engraving(fields, monkeypatch):
    """Measured on fixtures a and b (L5): MAE <= 2.7e-6/255, max 5.8e-5/255 (float32 slope, hex-exact colours)."""
    import topo_variants

    f = fields
    monkeypatch.setattr(topo_variants, "scene_lines", lambda s: R.scene_lines(f))
    e = err(looks_clahe.render("topo-engraving", "default", {}, f, {}), topo_variants.engraving(lab_stand_in(f)))
    assert e.mean() <= 1e-4 and e.max() <= 1e-3, (e.mean(), e.max())


@pytest.mark.parametrize("interp", ["cubic", "linear"])
def test_fringes_is_close_to_moire4_fringes(fields, monkeypatch, interp):
    """Approximate, recorded and not gated by looks.md 5: the lab blurs the carrier by 0.7 lambda (it keeps only the
    beat), the twin takes the beat term directly, so they differ wherever the phase changes within a few pixels.
    Measured on fixtures a and b (L5), bicubic: MAE 3.7 and 5.7 per 255; bilinear: 3.7 and 5.8. The bound only catches
    a broken recipe (a wrong constant or a missing term moves the MAE by tens)."""
    import moire4

    f = fields
    phase = R.moire_phase(f, R.MOIRE_DEFAULTS)
    monkeypatch.setattr(moire4, "field", lambda s: (f.m15, phase))
    e = err(R.render("moire", f, "fringes", interp=interp), moire4.fringes(lab_stand_in(f)))
    assert e.mean() <= 8, e.mean()


def region_ink(img, mask, tone, low):
    """Mean darkness of black ink on white, over the subject pixels of the darkest (low) or brightest tone quarter."""
    sel = (mask > 0.99) & ((tone < 0.25) if low else (tone > 0.75))
    return (1 - img[sel].mean(-1)).mean()


@pytest.mark.parametrize(
    "look, params",
    [
        ("moire-engraved", dict(ink="#000000", bg="#ffffff", bgDim=1.0)),
        ("topo-engraving", dict(ink="#000000", bg="#ffffff", bgInk="#ffffff")),
    ],
)
def test_lines_are_thicker_where_the_photo_is_dark_and_invertTone_swaps_it(fields, look, params):
    """The point of both looks: ink goes where the tone is dark; topo-engraving's invertTone puts it where it is
    bright."""
    from appref.fourier import tone

    f = fields
    t, _ = tone(f.lum)
    dark = looks_clahe.render(look, "default", params, f, {})
    assert region_ink(dark, f.m08, t, True) > region_ink(dark, f.m08, t, False)
    if look == "topo-engraving":
        light = looks_clahe.render(look, "default", {**params, "invertTone": True}, f, {})
        assert region_ink(light, f.m08, t, True) < region_ink(light, f.m08, t, False)


def test_without_gain_the_tone_is_not_read(fields):
    """lineGain 0 and widthGain 0 leave only the minimum: the picture does not depend on the photo's tone, so
    invertTone changes nothing and a flat luminance gives the same picture."""
    f = fields
    flat = replace(f, lum=np.full_like(f.lum, 0.5))
    for look, params in [("moire-engraved", dict(lineGain=0.0)), ("topo-engraving", dict(widthGain=0.0))]:
        a = looks_clahe.render(look, "default", params, f, {})
        np.testing.assert_array_equal(a, looks_clahe.render(look, "default", params, flat, {}))
    a = looks_clahe.render("topo-engraving", "default", dict(widthGain=0.0), f, {})
    b = looks_clahe.render("topo-engraving", "default", dict(widthGain=0.0, invertTone=True), f, {})
    np.testing.assert_array_equal(a, b)
