"""Static images for the app: look thumbnails and one example per catalogue model (engine.md section 11, U7).

    uv run --project explore python tools/export_images.py

Rendered by the Python reference (explore/appref), not the browser, from the committed fixtures. Writes, under app/public/:
- looks/<look>.webp (256 px) and looks/<look>-768.webp (768 px, the home hero): the look's first preset on fixture b
  (the portrait), person mode. Every look in contact_sheet.look_specs(): v0's four and each looks_<family>.py module's.
- models/<id>.webp (256 px): what the model sees, as the editor's field tabs draw it (engine.md 4.4): grey depth
  (T0.r), the person mask (T2.a), the edges, the DINO PCA colours (uD0.rgb), all on fixture b; BiRefNet's object mask
  on fixture c, the cat.
- fields/<field>.webp (512 px): the home page's "photo -> field -> look" strip (ui.md 2.1) on fixture b, person mode:
  the photo, grey depth, the normals (n/2 + 1/2), the TEED edges, the DINO PCA colours and the FFT view
  (log |F| of the luminance, zero frequency in the centre), drawn as the field tabs draw them. 512 px so the strip
  stays sharp on 2x screens.

Fixtures b and c are renders of CC0 photos (app/fixtures/README.md), so the images need no licence line. Nothing else
may be rendered here: no personal photos.

Deterministic: every step is numpy / OpenCV on fixed inputs, and the WebP encoder runs with fixed settings (lossy,
WEBP_QUALITY, method 6, single thread, no metadata), so a second run rewrites every file byte for byte.
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import contact_sheet  # noqa: E402
import export_fixtures as ef  # noqa: E402  (puts explore/ on the path)

from appref.dino import dino_group  # noqa: E402
from appref.fourier import spectrum, spectrum_view  # noqa: E402

LOOKS_DIR = ef.APP / "public" / "looks"
MODELS_DIR = ef.APP / "public" / "models"
FIELDS_DIR = ef.APP / "public" / "fields"
THUMB, FIELD, HERO = 256, 512, 768
WEBP_QUALITY = 82  # thin moire and contour lines stay crisp; much below this the chroma of coloured lines smears


def save_webp(path: Path, img8: np.ndarray):
    Image.fromarray(np.ascontiguousarray(img8), "RGB").save(path, "WEBP", quality=WEBP_QUALITY, method=6)
    print(f"  {path.relative_to(ef.ROOT)}  {path.stat().st_size:,} B")


def grey(a) -> np.ndarray:
    return np.dstack([a] * 3)


def dino_colours(fx: ef.Fixture, subject: str):
    f = fx.fields(subject)
    return dino_group(f.lum, f.eq, f.mask, fx.outputs["features"])["uD0"][..., :3]


# Catalogue model id -> (fixture, subject mode, field view). Every id of app/src/models/catalogue.ts is here;
# app/tests/unit/images.test.ts fails when one has no image.
MODEL_VIEWS = {
    "da-v2-small": ("b", "person", lambda fx, s: grey(fx.fields(s).depth)),
    "modnet": ("b", "person", lambda fx, s: grey(fx.fields(s).mask)),
    "birefnet-lite": ("c", "object", lambda fx, s: grey(fx.fields(s).mask)),
    "teed": ("b", "person", lambda fx, s: grey(fx.outputs["edges"])),
    "dinov2-small": ("b", "person", dino_colours),
}


def export_looks():
    fx = ef.Fixture("b")
    f = fx.fields("person")
    LOOKS_DIR.mkdir(parents=True, exist_ok=True)
    for look, (render, presets) in contact_sheet.look_specs().items():
        img8 = ef.R.to8_round(render(look, presets[0], {}, f, fx.outputs))
        save_webp(LOOKS_DIR / f"{look}-768.webp", ef.area_down(img8, HERO))
        save_webp(LOOKS_DIR / f"{look}.webp", ef.area_down(img8, THUMB))


def export_models():
    MODELS_DIR.mkdir(parents=True, exist_ok=True)
    fixtures = {}
    for model, (name, subject, view) in MODEL_VIEWS.items():
        fx = fixtures.setdefault(name, ef.Fixture(name))
        save_webp(MODELS_DIR / f"{model}.webp", ef.area_down(ef.R.to8_round(view(fx, subject)), THUMB))


def export_fields():
    fx = ef.Fixture("b")
    f = fx.fields("person")
    views = {
        "photo": fx.image,
        "depth": ef.R.to8_round(grey(f.depth)),
        "normals": ef.R.to8_round(0.5 * f.normal + 0.5),
        "edges": ef.R.to8_round(grey(fx.outputs["edges"])),
        "features": ef.R.to8_round(dino_colours(fx, "person")),
        "spectrum": ef.R.to8_round(grey(spectrum_view(spectrum(f.lum)))),
    }
    FIELDS_DIR.mkdir(parents=True, exist_ok=True)
    for field, img8 in views.items():
        save_webp(FIELDS_DIR / f"{field}.webp", ef.area_down(img8, FIELD))


if __name__ == "__main__":
    export_looks()
    export_models()
    export_fields()
