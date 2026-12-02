"""Shading family (unit L1): each look's regression against its lab function (round2.py, looks.md 5 point 2), and
the tables the twin shares with the shader that parity cannot see.

The lab gets the same fields as the twin (v0's depth-derived normals, the fixture's mask, eq and ds) on the
committed fixtures a and b, and its exact light vectors as float angles (the twin does not snap them to the step
grid). The generic contract, the golden regeneration and the preset differences are in test_looks.py.
"""
import sys
from pathlib import Path
from types import SimpleNamespace

import numpy as np
import pytest

from appref import looks_common as C
from appref import looks_shading as S

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import export_fixtures as ef  # noqa: E402

CLAY_LIGHT = (-0.7, -0.5, 0.55)  # the lab's clayshade default
STUDIO_KEY = (-0.8, -0.4, 0.45)


@pytest.fixture(scope="module", params=["a", "b"])
def fixture(request):
    fx = ef.Fixture(request.param)
    fx.name = request.param
    return fx


def gap(twin, lab, keep=True):
    """(MAE, max) over the channels of the pixels in `keep`, in 1/255."""
    d = np.abs(np.asarray(twin, np.float64) - np.asarray(lab, np.float64)) * 255
    d = d if keep is True else d[keep]
    return d.mean(), d.max()


# look -> (lab function, the lab's light vector, MAE and max bounds in 1/255: the measured gap with headroom)
REGRESSION = {
    # measured on a and b (L1): clay .10 / .40, studio .08 / .60, chrome .006 / .50, foil 1e-5 / 4e-4,
    # scan .03 / .25, engraved .10 / .50, xray .03 / .57, glow 0 / 1e-4. What is left of the colour looks is the
    # lab's colours rounded to hex (at most 0.5 per channel); foil and glow have no colour to round.
    "clay": ("clay_hd", CLAY_LIGHT, 0.15, 0.5),
    "studio": ("clay_studio", STUDIO_KEY, 0.15, 0.7),
    "chrome": ("clay_chrome", None, 0.02, 0.6),
    "foil": ("clay_foil", CLAY_LIGHT, 1e-4, 1e-2),
    "scan": ("clay_scan", CLAY_LIGHT, 0.06, 0.3),
    "engraved": ("clay_engraved", CLAY_LIGHT, 0.15, 0.6),
    "xray": ("clay_xray", CLAY_LIGHT, 0.08, 0.7),
    "glow": ("sunset_hd", CLAY_LIGHT, 1e-3, 1e-2),
}


@pytest.mark.parametrize("look", REGRESSION)
def test_look_matches_its_lab_function(fixture, look):
    import round2

    lab_fn, vec, mae_max, max_max = REGRESSION[look]
    f = fixture.fields()
    overrides = dict(zip(("az", "el"), C.light_angles(vec))) if vec else {}
    lab = SimpleNamespace(n=f.normal, mask=f.mask, eq=f.eq, ds=f.ds)
    keep = True
    if look == "scan":
        # exact stripe edges (phase a multiple of 1/2): the lab's float32 sin decides them by rounding error
        x2 = 2 * S.scan_phase(f, S.LOOKS["scan"].defaults)
        keep = np.broadcast_to(x2 != np.floor(x2), f.eq.shape)
    mae, mx = gap(S.render(look, "default", overrides, f, {}), getattr(round2, lab_fn)(lab), keep)
    print(f"GAP {look} {fixture.name}: MAE {mae:.5f} max {mx:.4f}")
    assert mae <= mae_max and mx <= max_max, (mae, mx)
