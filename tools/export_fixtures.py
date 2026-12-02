"""Public-domain / CC0 photo -> app fixture (model outputs on disk) + parity goldens (+ start-screen examples).

docs/spec/foundation.md section 5, engine.md section 11, looks.md section 5. Runs in the lab's uv env:

    HF_HUB_DISABLE_XET=1 uv run --project explore python tools/export_fixtures.py tools/portraits/plain-lindgren.jpg a
    HF_HUB_DISABLE_XET=1 uv run --project explore python tools/export_fixtures.py tools/portraits/outdoor-fishmonger.jpg b --examples
    HF_HUB_DISABLE_XET=1 uv run --project explore python tools/export_fixtures.py tools/scenes/animal-cat.jpg c

A full export crops the photo (portraits: the lab's face crop; scenes: the centred square), runs every task of its
kind with the reference models (appref/signals_onnx.py: TASKS, MODELS) and writes app/fixtures/<name>/: image.png,
one file per task output (signals_onnx.OUTPUT_FILES), meta.json, then the goldens. --examples also writes
app/public/examples/<name>__<effect>-<preset>.webp (512 px).

Model outputs only, on the committed image.png (then the goldens), e.g. after a model pin changes:

    HF_HUB_DISABLE_XET=1 uv run --project explore python tools/export_fixtures.py --outputs a --tasks edges features

Goldens only (no model run), from the committed fixture files, e.g. after a reference change or a new golden:

    uv run --project explore python tools/export_fixtures.py --goldens a

Golden registry. Goldens come from look sets, one golden/index file each:
- v0's four looks (appref/render.py, V0_GOLDENS below) -> golden/index.json
- every explore/appref/looks_<family>.py except looks_common.py -> golden/index-<family>.json. Such a module exports
    GOLDENS: dict[fixture, list[(stem, look, preset, overrides)]] where a tuple may carry a fifth item, the subject
      mode ('person' default, 'scene', 'object'). File: golden/<stem>.png, so stems are unique per fixture across
      all modules (checked); convention <look>__<variant>.
    render(look, preset, overrides, f, outputs) -> (S, S, 3) float RGB in 0..1, S >= 512 (1024 in practice).
      f: appref.derive Fields of the fixture for the golden's subject mode, float32 (what the base textures hold);
      outputs: signals_onnx.load_outputs(fixture), task -> decoded model output (edges, features, ...).
  The registry rounds the render to 8 bit and area-downsamples it to 512, as the browser's parity test does. Arrays
  in f and outputs are read-only (shared by every module). A golden a module drops: delete its PNG by hand.

Only for the public-domain / CC0 photos in tools/portraits and tools/scenes (SOURCES.md): fixtures are committed.
"""
from __future__ import annotations

import argparse
import hashlib
import importlib
import json
import os
import sys
from pathlib import Path
from typing import Callable, NamedTuple

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "explore"))

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image, ImageOps  # noqa: E402

from appref import render as R  # noqa: E402
from appref import signals_onnx as so  # noqa: E402
from appref.derive import derive, quantise  # noqa: E402

APP = ROOT / "app"
APPREF = ROOT / "explore" / "appref"
N = 1024
GOLDEN_SIZE = 512
SUBJECTS = ("person", "scene", "object")
PORTRAIT_TASKS = ["depth", "mask-person", "edges", "features"]
SCENE_TASKS = PORTRAIT_TASKS + ["mask-object"]

# Licence data per source file (copied from tools/portraits/SOURCES.md and tools/scenes/SOURCES.md).
SOURCES = {
    "plain-lindgren.jpg": dict(
        kind="portrait",
        source_url="https://commons.wikimedia.org/wiki/File:Kjell_Lindgren_Official_NASA_Portrait_in_2021_(cropped).jpg",
        author="NASA / Josh Valcarcel (JSC, 2021-05-07)",
        licence="Public domain (PD-USGov-NASA)",
    ),
    "outdoor-fishmonger.jpg": dict(
        kind="portrait",
        source_url="https://commons.wikimedia.org/wiki/File:Fishmonger_smiling.jpg",
        author='Wilfredor (Commons user "The Photographer"), own work, 2013-03-16',
        licence="CC0 1.0 (self|cc-zero; page also carries consent|full)",
    ),
    "glasses-hammock.jpg": dict(
        kind="portrait",
        source_url="https://commons.wikimedia.org/wiki/File:Christina_M._Hammock_portrait.jpg",
        author="NASA / Robert Markowitz (JSC2014-E-007974, 2014-01-10)",
        licence="Public domain (PD-USGov-NASA)",
    ),
    "animal-cat.jpg": dict(
        kind="scene",
        source_url="https://commons.wikimedia.org/wiki/File:Domestic_shorthair_cat_portrait_in_grass.jpg",
        author="Marko Milivojevic (via pixnio.com)",
        licence="CC0 1.0 (Creative Commons Zero, Public Domain Dedication)",
    ),
}

# v0's goldens: one per shader path (effects.md 5). (file stem, effect, preset, overrides in app param names)
GOLDENS_FULL = [
    ("moire__classic", "moire", "sunset", {}),
    ("moire__radial", "moire", "radial", {}),
    ("moire__rgb", "moire", "rgb", {}),
    ("moire__dots", "moire", "dots", {}),
    ("moire__woven", "moire", "woven", {}),
    ("moire__fringes", "moire", "fringes", {}),
    ("bands__k3", "bands", "muted", {}),
    ("bands__k4", "bands", "sunset_cycle", {}),
    ("topo__two-tone", "topo", "mono", {}),
    ("topo__ramp", "topo", "accent", {}),
    ("depth__scene", "depth", "raw", {}),
    ("depth__subject-sunset", "depth", "sunset", {}),
    # options and params the goldens above leave at one value (app/src/effects/goldens.test.ts checks coverage):
    # solid ink (classic / radial), the grating rotation (classic only) and invert
    ("moire__classic-solid", "moire", "mono", {}),
    ("moire__classic-angle30", "moire", "sunset", {"angle": 30}),
    ("depth__subject-invert", "depth", "subject", {"invert": True}),
]
GOLDENS_SMALL = [g for g in GOLDENS_FULL if g[0] in ("moire__classic", "bands__k3", "topo__two-tone")]
# Fixture c: v0's two looks among the six other-mode goldens of looks.md 5 (the look units add the other four).
V0_GOLDENS = {
    "a": GOLDENS_FULL,
    "b": GOLDENS_SMALL,
    "c": [("depth__object", "depth", "sunset", {}, "object"), ("bands__scene", "bands", "muted", {}, "scene")],
}
EXAMPLES = [("moire", "sunset"), ("bands", "muted"), ("topo", "mono")]

# app param names -> appref names, where they differ
APP_TO_REF = {"lambda": "lam"}


def render_v0(look, preset, overrides, f, outputs):
    ov = {APP_TO_REF.get(k, k): v for k, v in overrides.items()}
    return R.render(look, f, preset, ov, interp="linear")


class LookSet(NamedTuple):
    index: str  # golden/<index>
    goldens: dict  # fixture -> [(stem, look, preset, overrides[, subject])]
    render: Callable


def look_sets() -> list[LookSet]:
    sets = [LookSet("index.json", V0_GOLDENS, render_v0)]
    for p in sorted(APPREF.glob("looks_*.py")):
        if p.stem == "looks_common":  # the look kit (L0), not a family
            continue
        mod = importlib.import_module(f"appref.{p.stem}")
        sets.append(LookSet(f"index-{p.stem.removeprefix('looks_')}.json", mod.GOLDENS, mod.render))
    return sets


def check_goldens(sets: list[LookSet], name: str, tasks):
    """Fail before rendering anything: a bad subject mode, object mode on a fixture without an object mask, or two
    goldens of one fixture writing the same file. tasks: the fixture's task outputs."""
    seen = {}
    for s in sets:
        for g in s.goldens.get(name, []):
            if not 4 <= len(g) <= 5 or (len(g) == 5 and g[4] not in SUBJECTS):
                raise ValueError(f"{s.index}: bad golden {g!r} (stem, look, preset, overrides[, subject])")
            if len(g) == 5 and g[4] == "object" and "mask-object" not in tasks:
                raise ValueError(f"{s.index}: {g[0]!r} is in object mode, but fixture {name} has no mask-object")
            if g[0] in seen:
                raise ValueError(f"{name}: golden {g[0]!r} is in {seen[g[0]]} and {s.index}")
            seen[g[0]] = s.index


def crop_face(path: Path):
    """Lab crop rule (explore/extract.py): EXIF-transpose, long side <= 2048, YuNet face box x 2.4 nudged down
    0.15 x face height, resized to 1024 with INTER_AREA. Returns the crop and its box in source pixels."""
    from extract import MAX_SIDE, face_box, load, square_crop

    with Image.open(path) as im0:
        W0, H0 = ImageOps.exif_transpose(im0).size
    rgb = np.asarray(load(path))
    h, w = rgb.shape[:2]
    y0, x0, s = square_crop(h, w, face_box(rgb))
    crop = cv2.resize(rgb[y0:y0 + s, x0:x0 + s], (N, N), interpolation=cv2.INTER_AREA)
    k = W0 / w  # load() scales the long side to MAX_SIDE
    box = dict(x=round(x0 * k), y=round(y0 * k), size=round(s * k), source_size=[W0, H0], work_size=[w, h],
               work_box=[int(x0), int(y0), int(s)], max_side=MAX_SIDE)
    return crop, box


def crop_centre(path: Path):
    """Scenes: EXIF-transpose, the centred square, resized to 1024 with INTER_AREA (no face to frame)."""
    with Image.open(path) as im:
        rgb = np.asarray(ImageOps.exif_transpose(im).convert("RGB"))
    h, w = rgb.shape[:2]
    s = min(h, w)
    y0, x0 = (h - s) // 2, (w - s) // 2
    crop = cv2.resize(rgb[y0:y0 + s, x0:x0 + s], (N, N), interpolation=cv2.INTER_AREA)
    return crop, dict(x=x0, y=y0, size=s, source_size=[w, h])


def area_down(img8: np.ndarray, size: int) -> np.ndarray:
    """Area downsample of an 8-bit render, rounded (np.round: half to even), as appref.render.golden does."""
    if img8.shape[0] == size:
        return img8
    return np.round(cv2.resize(img8.astype(np.float32), (size, size), interpolation=cv2.INTER_AREA)).astype(np.uint8)


def save_png(path: Path, rgb8: np.ndarray):
    # Plain RGB PNG, no ICC / gAMA / sRGB chunks: browsers then decode the exact values.
    Image.fromarray(rgb8, "RGB").save(path, optimize=True)


def write_meta(out: Path, meta: dict):
    (out / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")


def run_tasks(name: str, tasks: list[str]):
    """Run model tasks on the committed crop; write each output file and its model pin in meta.json."""
    out = APP / "fixtures" / name
    image = so.load_image(name)
    meta = so.load_meta(name)
    for t in tasks:
        (out / so.OUTPUT_FILES[t]).write_bytes(so.encode_output(t, so.TASKS[t](image)))
        meta["models"][t] = so.MODELS[t]
        print(f"  {so.OUTPUT_FILES[t]}")
    meta["models"] = {t: meta["models"][t] for t in so.OUTPUT_FILES if t in meta["models"]}  # stable order
    write_meta(out, meta)


class Fixture:
    """A fixture's committed files, with base fields derived once per subject mode."""

    def __init__(self, name: str):
        self.image = so.load_image(name)
        self.outputs = so.load_outputs(name)
        self._fields = {}

    def fields(self, subject="person"):
        """Derived from the quantised files, float32 like the textures (appref.render.golden)."""
        if subject not in self._fields:
            d, m = quantise(self.outputs["depth"], so.subject_mask(self.outputs, subject))
            f = derive(self.image, d, m).as_float32()
            for a in vars(f).values():  # shared by every look module's render
                if isinstance(a, np.ndarray):
                    a.setflags(write=False)
            self._fields[subject] = f
        return self._fields[subject]


def write_goldens(name: str):
    out = APP / "fixtures" / name / "golden"
    sets = look_sets()
    fx = Fixture(name)
    check_goldens(sets, name, fx.outputs)
    print(f"{name}: goldens")
    for s in sets:
        goldens = s.goldens.get(name, [])
        if not goldens:
            continue
        out.mkdir(parents=True, exist_ok=True)
        index = []
        for stem, look, preset, overrides, *rest in goldens:
            subject = rest[0] if rest else "person"
            rgb = s.render(look, preset, overrides, fx.fields(subject), fx.outputs)
            save_png(out / f"{stem}.png", area_down(R.to8_round(rgb), GOLDEN_SIZE))
            entry = dict(file=f"{stem}.png", effect=look, preset=preset, overrides=overrides, size=GOLDEN_SIZE)
            index.append(entry | ({"subject": subject} if subject != "person" else {}))
            print(f"  golden/{stem}.png")
        (out / s.index).write_text(json.dumps(index, indent=2) + "\n")


def write_examples(name: str):
    ex = APP / "public" / "examples"
    ex.mkdir(parents=True, exist_ok=True)
    f = Fixture(name).fields()
    for effect, preset in EXAMPLES:
        img = area_down(R.to8_round(render_v0(effect, preset, {}, f, {})), 512)
        p = ex / f"{name}__{effect}-{preset}.webp"
        Image.fromarray(img, "RGB").save(p, "WEBP", quality=88, method=6)
        print(f"  {p.relative_to(ROOT)}")


def export(photo: Path, name: str):
    src = SOURCES.get(photo.name)
    if src is None or photo.resolve().parent not in (ROOT / "tools" / "portraits", ROOT / "tools" / "scenes"):
        sys.exit(f"{photo.name}: not a known public-domain / CC0 photo (tools/portraits, tools/scenes SOURCES.md)")
    src = dict(src)
    kind = src.pop("kind")
    crop, box = (crop_face if kind == "portrait" else crop_centre)(photo)
    out = APP / "fixtures" / name
    out.mkdir(parents=True, exist_ok=True)
    save_png(out / "image.png", crop)
    write_meta(out, dict(name=name, source_file=str(photo.resolve().relative_to(ROOT)),
                         source_sha1=hashlib.sha1(photo.read_bytes()).hexdigest(), **src, crop=box, models={}))
    print(f"{name}: crop {box['x']},{box['y']} {box['size']}px of {box['source_size']}")
    run_tasks(name, PORTRAIT_TASKS if kind == "portrait" else SCENE_TASKS)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("photo", type=Path, nargs="?")
    ap.add_argument("name", nargs="?")
    ap.add_argument("--goldens", metavar="NAME", help="only re-render the goldens of an existing fixture (no models)")
    ap.add_argument("--outputs", metavar="NAME", help="re-run model tasks on an existing fixture's crop, then goldens")
    ap.add_argument("--tasks", nargs="+", choices=list(so.TASKS), help="with --outputs: only these (default: all it has)")
    ap.add_argument("--examples", action="store_true", help="also write start-screen examples (CC0 photo only)")
    args = ap.parse_args()

    existing = args.goldens or args.outputs
    if existing and (args.photo or args.name or args.examples or (args.goldens and args.outputs)):
        ap.error("--goldens NAME and --outputs NAME take no photo, name or --examples, and not both")
    if args.tasks and not args.outputs:
        ap.error("--tasks needs --outputs NAME")
    if not existing and not (args.photo and args.name):
        ap.error("photo and name are required (or --goldens NAME, --outputs NAME)")
    name = existing or args.name
    if (existing and not (APP / "fixtures" / name / "meta.json").exists()):
        sys.exit(f"{name}: no fixture there (run the full export first)")

    if args.outputs:
        print(f"{name}: model outputs on the committed crop")
        run_tasks(name, args.tasks or list(so.load_meta(name)["models"]))
    elif not args.goldens:
        export(args.photo, name)
    write_goldens(name)
    if args.examples:
        write_examples(name)


if __name__ == "__main__":
    main()
