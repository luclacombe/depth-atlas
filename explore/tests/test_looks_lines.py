"""Lines family twins after v0 (docs/spec/looks.md 3.2): terrain against the lab. The module contract, goldens and
preset differences of every looks_<family>.py are checked in test_looks.py. topo's `sunset` preset is exempt from the
lab regression (an approximation by design, looks.md 5 point 2).
"""
from types import SimpleNamespace

import numpy as np
import pytest

from appref import looks_common as C
from appref import looks_lines
from test_looks import ef, gap

LAB_LIGHT = (-0.7, -0.5, 0.55)


@pytest.fixture(scope="module", params=["a", "b"])
def fixture(request):
    fx = ef.Fixture(request.param)
    fx.name = request.param
    return fx


def test_terrain_matches_round2_terrain_hd(fixture):
    """Measured on fixtures a and b (L2): MAE <= 3.4e-6/255, max 4.6e-5/255 (float32 shade, hex-exact colours)."""
    import round2

    f = fixture.fields()
    az, el = C.light_angles(LAB_LIGHT)
    mae, mx = gap(looks_lines.render("terrain", "default", dict(az=az, el=el), f, {}),
                  round2.terrain_hd(SimpleNamespace(n=f.normal, mask=f.mask, eq=f.eq)))
    assert mae.max() <= 1e-4 and mx.max() <= 1e-3, (mae, mx)


def test_terrain_has_flat_tints_and_darkens_only_at_the_steps(fixture):
    """With the contours off the picture is the tint of each step times the light, so a step's tint is one colour
    wherever the light is the same; with them on, only pixels near a step edge get darker."""
    f = fixture.fields()
    off = looks_lines.render("terrain", "default", dict(contour=0.0), f, {})
    on = looks_lines.render("terrain", "default", {}, f, {})
    assert (on <= off + 1e-6).all()
    assert 0 < (on < off - 1e-4).mean() < 0.5
