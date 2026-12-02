"""Depth family twins (docs/spec/looks.md 3.1) after v0: normals (unit L0). v0's depth lives in appref/render.py.

The pattern for looks_<family>.py: a Look per look (app param names, defaults and presets as in
app/src/effects/families/<family>.ts), GOLDENS and render for tools/export_fixtures.py, which writes
golden/index-depth.json.
"""
from __future__ import annotations

from . import looks_common as C


def normals(f, p, outputs):
    """onBg(n' * 0.5 + 0.5, bg), n' = n scaled by bump (lab `normal_map`)."""
    n = C.bumped(f.normal, p["bump"])
    return C.on_bg(n * 0.5 + 0.5, p["bg"], f.mask)


LOOKS = {
    "normals": C.Look(normals, dict(bump=1.0, bg="#000000"),
                      {"default": {}, "soft": dict(bump=0.5, bg="#0d1117")}),
}

# fixture -> [(stem, look, preset, overrides[, subject])]: each look's default on a, one look per family on b
GOLDENS = {
    "a": [("normals__default", "normals", "default", {})],
    "b": [("normals__default", "normals", "default", {})],
}


def render(look, preset, overrides, f, outputs):
    return C.render(LOOKS, look, preset, overrides, f, outputs)
