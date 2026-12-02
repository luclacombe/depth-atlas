"""Print family twins (docs/spec/looks.md 3.4): dither, ink and ink-topo against the lab, and what the goldens cannot
see. The module contract, goldens and preset differences of every looks_<family>.py are checked in test_looks.py.
"""
from types import SimpleNamespace

import numpy as np
import pytest

from appref import looks_common as C
from appref import looks_print
from test_looks import ef, gap

LAB_LIGHT = (-0.7, -0.5, 0.55)


@pytest.fixture(scope="module", params=["a", "b"])
def fixture(request):
    fx = ef.Fixture(request.param)
    fx.name = request.param
    return fx


def lab_scene(f, outputs):
    """The lab's `S` as far as the print looks read it."""
    return SimpleNamespace(n=f.normal, mask=f.mask, eq=f.eq, lum=f.lum, edges=outputs["edges"])


# ---------------- regression vs the lab (looks.md 5 point 2) ----------------
def test_dither_matches_round2_bayer_hd(fixture):
    """Measured on fixtures a and b (L2): MAE 0, max 0 (the block mean and the matrix are exact)."""
    import round2

    f = fixture.fields()
    mae, mx = gap(looks_print.render("dither", "default", {}, f, fixture.outputs),
                  round2.bayer_hd(lab_scene(f, fixture.outputs)))
    assert mae.max() <= 1e-4 and mx.max() <= 1e-3, (mae, mx)


def test_dither_light_matches_round2_clay_dither(fixture):
    """The light source with the lab's constants (preset clay, ambient 0.08): measured MAE 0, max 0 on a and b."""
    import round2

    f = fixture.fields()
    az, el = C.light_angles(LAB_LIGHT)
    mae, mx = gap(looks_print.render("dither", "clay", dict(az=az, el=el), f, fixture.outputs),
                  round2.clay_dither(lab_scene(f, fixture.outputs)))
    assert mae.max() <= 1e-4 and mx.max() <= 1e-3, (mae, mx)


@pytest.mark.parametrize("cell", [1, 2, 4])
def test_dither_cells_match_the_lab_dither(fixture, cell):
    """looks.md 5 point 4: the cell is the bound of the block loop. The lab's `dither` (cv2 INTER_AREA, Bayer tile,
    INTER_NEAREST) at the three cell sizes, on the same tone."""
    import round2

    f = fixture.fields()
    tone = (0.75 * f.eq + 0.25 * f.lumN) * f.mask
    lab = C.ramp(round2.dither(tone.astype(np.float32), levels=3, cell=cell), "bayer")
    twin = looks_print.render("dither", "default", dict(cell=str(cell), lumMix=0.25), f, fixture.outputs)
    mae, mx = gap(twin, lab)
    assert mae.max() <= 1e-4 and mx.max() <= 1e-3, (mae, mx)


def test_ink_matches_m4_new_ink(fixture):
    """Measured on fixtures a and b (L2): MAE <= 2.3e-6/255, max 3.5e-5/255."""
    import m4_looks

    f = fixture.fields()
    mae, mx = gap(looks_print.render("ink", "default", {}, f, fixture.outputs),
                  m4_looks.new_ink(lab_scene(f, fixture.outputs)))
    assert mae.max() <= 1e-4 and mx.max() <= 1e-3, (mae, mx)


def test_ink_topo_matches_m4_new_ink_topo(fixture):
    """Measured on fixtures a and b (L2): MAE <= 1.2e-6/255, max 1.6e-5/255."""
    import m4_looks

    f = fixture.fields()
    mae, mx = gap(looks_print.render("ink-topo", "default", {}, f, fixture.outputs),
                  m4_looks.new_ink_topo(lab_scene(f, fixture.outputs)))
    assert mae.max() <= 1e-4 and mx.max() <= 1e-3, (mae, mx)


# ---------------- what parity cannot see ----------------
@pytest.mark.parametrize("cell", [1, 2, 4])
def test_dither_prints_one_colour_per_block(fixture, cell):
    f = fixture.fields()
    out = looks_print.render("dither", "default", dict(cell=str(cell)), f, fixture.outputs)
    n = out.shape[0]
    blocks = out.reshape(n // cell, cell, n // cell, cell, 3)
    assert (blocks == blocks[:, :1, :, :1]).all()


def test_dither_two_levels_print_only_the_palette_ends(fixture):
    f = fixture.fields()
    out = looks_print.render("dither", "clay", {}, f, fixture.outputs)
    ends = np.array([C.hx("#0e0c22"), C.hx("#ff965a")])
    assert np.isin(np.unique(out.reshape(-1, 3), axis=0), ends).all()


def test_ink_prints_paper_without_edges_and_ink_on_full_edges():
    f = ef.Fixture("a").fields()
    zero = np.zeros_like(f.eq)
    paper = looks_print.render("ink", "default", {}, f, {"edges": zero})
    assert (paper == C.hx("#f4ecdc")).all()
    full = looks_print.render("ink", "default", dict(depth=0.0, weight=3.0, outside=1.0), f, {"edges": zero + 1})
    np.testing.assert_allclose(full, np.broadcast_to(C.hx("#14121e"), full.shape), atol=1e-6)


def test_ink_topo_keeps_its_contours_inside_the_subject():
    f = ef.Fixture("a").fields()
    zero = np.zeros_like(f.eq)
    out = looks_print.render("ink-topo", "default", {}, f, {"edges": zero})
    outside = f.mask == 0
    assert outside.any() and (out[outside] == C.hx("#0d1117")).all()
    assert (out[f.mask == 1] != C.hx("#0d1117")).any(-1).any()
