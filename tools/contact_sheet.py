"""Contact sheet for the owner's taste check (engine.md section 11, M6): every preset of the given looks on the CC0
fixtures b (person mode) and c (the cat, object mode), labelled, one row per look. Rendered by the Python twins
(appref), which the parity tests hold to the shaders.

    uv run --project explore python tools/contact_sheet.py OUT.png normals depth

A look unit runs it for its own looks. OUT goes outside the repo: the sheet is never committed.
"""
from __future__ import annotations

import argparse
import importlib
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parent))
import export_fixtures as ef  # noqa: E402  (puts explore/ on the path)

FIXTURES = [("b", "person"), ("c", "object")]
TILE = 256
LABEL = 22  # px of label strip under each tile


def look_specs() -> dict:
    """look id -> (render(look, preset, overrides, f, outputs), preset ids): v0's looks and every looks module's."""
    specs = {look: (ef.render_v0, list(presets)) for look, (_, _, presets) in ef.R.EFFECTS.items()}
    for p in sorted(ef.APPREF.glob("looks_*.py")):
        if p.stem == "looks_common":
            continue
        mod = importlib.import_module(f"appref.{p.stem}")
        specs |= {look: (mod.render, list(spec.presets)) for look, spec in mod.LOOKS.items()}
    return specs


def sheet(looks: list[str]) -> Image.Image:
    specs = look_specs()
    unknown = [look for look in looks if look not in specs]
    if unknown:
        sys.exit(f"unknown looks {unknown}; known: {sorted(specs)}")
    fixtures = [(name, subject, ef.Fixture(name)) for name, subject in FIXTURES]
    cols = max(len(specs[look][1]) for look in looks) * len(fixtures)
    out = Image.new("RGB", (cols * TILE, len(looks) * (TILE + LABEL)), (13, 17, 23))
    draw = ImageDraw.Draw(out)
    font = ImageFont.load_default(size=14)
    for row, look in enumerate(looks):
        render, presets = specs[look]
        tiles = [(preset, fx) for preset in presets for fx in fixtures]
        for col, (preset, (name, subject, fx)) in enumerate(tiles):
            rgb = render(look, preset, {}, fx.fields(subject), fx.outputs)
            img = ef.area_down(ef.R.to8_round(rgb), TILE)
            x, y = col * TILE, row * (TILE + LABEL)
            out.paste(Image.fromarray(np.ascontiguousarray(img), "RGB"), (x, y))
            draw.text((x + 6, y + TILE + 3), f"{look} / {preset} · {name}", fill=(230, 237, 243), font=font)
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out", type=Path)
    ap.add_argument("looks", nargs="+")
    args = ap.parse_args()
    args.out.parent.mkdir(parents=True, exist_ok=True)
    sheet(args.looks).save(args.out)
    print(args.out)


if __name__ == "__main__":
    main()
