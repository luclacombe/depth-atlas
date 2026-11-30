"""The two export registries (engine.md 11): tools/export_fixtures.py (goldens per look set) and
tools/export_test_vectors.py (vector sets). Regenerating through them must leave the committed files unchanged."""
import json
import sys
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
import export_fixtures as ef  # noqa: E402
import export_test_vectors as ev  # noqa: E402


def test_v0_look_set_comes_first_and_writes_index_json():
    sets = ef.look_sets()
    assert sets[0].index == "index.json" and sets[0].goldens is ef.V0_GOLDENS
    assert all(s.index.startswith("index-") for s in sets[1:])


def test_check_goldens_rejects_duplicate_stems_and_bad_subjects():
    v0 = ef.LookSet("index.json", {"a": [("x__a", "depth", "raw", {})]}, ef.render_v0)
    clash = ef.LookSet("index-clay.json", {"a": [("x__a", "clay", "default", {})]}, ef.render_v0)
    tasks = ["depth", "mask-person"]
    with pytest.raises(ValueError, match="x__a"):
        ef.check_goldens([v0, clash], "a", tasks)
    bad = ef.LookSet("index-clay.json", {"a": [("y", "clay", "default", {}, "pet")]}, ef.render_v0)
    with pytest.raises(ValueError, match="bad golden"):
        ef.check_goldens([v0, bad], "a", tasks)
    ef.check_goldens([v0, bad], "b", tasks)  # other fixtures are not affected
    obj = ef.LookSet("index-clay.json", {"a": [("y", "clay", "default", {}, "object")]}, ef.render_v0)
    with pytest.raises(ValueError, match="no mask-object"):
        ef.check_goldens([v0, obj], "a", tasks)
    ef.check_goldens([v0, obj], "a", tasks + ["mask-object"])


@pytest.mark.parametrize("name, stem", [("b", "moire__classic"), ("c", "bands__scene")])
def test_golden_through_the_registry_matches_the_committed_png(name, stem):
    fx = ef.Fixture(name)
    stem, look, preset, overrides, *rest = next(g for g in ef.V0_GOLDENS[name] if g[0] == stem)
    rgb = ef.render_v0(look, preset, overrides, fx.fields(*rest), fx.outputs)
    got = ef.area_down(ef.R.to8_round(rgb), ef.GOLDEN_SIZE)
    want = np.asarray(Image.open(ef.APP / "fixtures" / name / "golden" / f"{stem}.png"))
    np.testing.assert_array_equal(got, want)


def test_check_sets_rejects_a_case_written_twice():
    sets = {"v0": ("x", {"a": None}), "signals": ("x", {"a": None})}
    with pytest.raises(ValueError, match="x/a"):
        ev.check_sets(sets)
    ev.check_sets({"v0": ("x", {"a": None}), "signals": ("y", {"a": None})})


def test_signals_vectors_regenerate_byte_identical():
    out, cases = ev.vector_sets()["signals"]
    for case, fn in cases.items():
        arrays, extra = fn()
        manifest = json.loads((ROOT / out / f"{case}.json").read_text())
        assert manifest == dict(case=case, arrays=[dict(name=k, length=int(np.size(v))) for k, v in arrays.items()],
                                **extra)
        data = b"".join(np.ascontiguousarray(v, "<f4").tobytes() for v in arrays.values())
        assert data == (ROOT / out / f"{case}.f32").read_bytes(), case
