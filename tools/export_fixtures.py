"""Public-domain portrait -> app fixture (RawSignals on disk) + parity goldens (+ start-screen examples).

docs/spec/foundation.md section 5. Runs in the lab's uv env:

    HF_HUB_DISABLE_XET=1 uv run --project explore python tools/export_fixtures.py tools/portraits/plain-lindgren.jpg a
    HF_HUB_DISABLE_XET=1 uv run --project explore python tools/export_fixtures.py tools/portraits/outdoor-fishmonger.jpg b --examples --small

Writes app/fixtures/<name>/{image.png, depth.u16, mask.u8, meta.json, golden/<effect>__<style>.png, golden/index.json}
and, with --examples, app/public/examples/<name>__<effect>-<preset>.webp (512 px).

Goldens only (no model run): re-render the goldens of an existing fixture from its committed image.png, depth.u16
and mask.u8, e.g. after a reference change:

    uv run --project explore python tools/export_fixtures.py --goldens a
    uv run --project explore python tools/export_fixtures.py --goldens b --small

Only for the public-domain / CC0 portraits in tools/portraits (SOURCES.md): fixtures are committed to git.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from pathlib import Path

os.environ.setdefault("HF_HUB_DISABLE_XET", "1")

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "explore"))

import cv2  # noqa: E402
import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

from appref import render as R  # noqa: E402
from appref import signals_onnx as so  # noqa: E402
from appref.derive import derive, quantise  # noqa: E402

APP = ROOT / "app"
N = 1024
GOLDEN_SIZE = 512

# Licence data per source file (copied from tools/portraits/SOURCES.md).
SOURCES = {
    "plain-lindgren.jpg": dict(
        source_url="https://commons.wikimedia.org/wiki/File:Kjell_Lindgren_Official_NASA_Portrait_in_2021_(cropped).jpg",
        author="NASA / Josh Valcarcel (JSC, 2021-05-07)",
        licence="Public domain (PD-USGov-NASA)",
    ),
    "outdoor-fishmonger.jpg": dict(
        source_url="https://commons.wikimedia.org/wiki/File:Fishmonger_smiling.jpg",
        author='Wilfredor (Commons user "The Photographer"), own work, 2013-03-16',
        licence="CC0 1.0 (self|cc-zero; page also carries consent|full)",
    ),
    "glasses-hammock.jpg": dict(
        source_url="https://commons.wikimedia.org/wiki/File:Christina_M._Hammock_portrait.jpg",
        author="NASA / Robert Markowitz (JSC2014-E-007974, 2014-01-10)",
        licence="Public domain (PD-USGov-NASA)",
    ),
}

# One golden per shader path (effects.md 5). (file stem, effect, preset, overrides in app param names)
GOLDENS_FULL = [
    ("moire__classic", "moire", "sunset", {}),
    ("moire__radial", "moire", "radial", {}),
    ("moire__rgb", "moire", "rgb", {}),
    ("moire__dots", "moire", "dots", {}),
    ("moire__woven", "moire", "woven", {}),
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
EXAMPLES = [("moire", "sunset"), ("bands", "muted"), ("topo", "mono")]

# app param names -> appref names, where they differ
APP_TO_REF = {"lambda": "lam"}


def crop_photo(path: Path):
    """Lab crop rule (explore/extract.py): EXIF-transpose, long side <= 2048, YuNet face box x 2.4 nudged down
    0.15 x face height, resized to 1024 with INTER_AREA. Returns the crop and its box in source pixels."""
    from extract import MAX_SIDE, face_box, load, square_crop

    with Image.open(path) as im0:
        from PIL import ImageOps

        W0, H0 = ImageOps.exif_transpose(im0).size
    rgb = np.asarray(load(path))
    h, w = rgb.shape[:2]
    y0, x0, s = square_crop(h, w, face_box(rgb))
    crop = cv2.resize(rgb[y0:y0 + s, x0:x0 + s], (N, N), interpolation=cv2.INTER_AREA)
    k = W0 / w  # load() scales the long side to MAX_SIDE
    box = dict(x=round(x0 * k), y=round(y0 * k), size=round(s * k), source_size=[W0, H0], work_size=[w, h],
               work_box=[int(x0), int(y0), int(s)], max_side=MAX_SIDE)
    return crop, box


def area_down(img8: np.ndarray, size: int) -> np.ndarray:
    """Area downsample of an 8-bit render, rounded (np.round: half to even), as appref.render.golden does."""
    if img8.shape[0] == size:
        return img8
    return np.round(cv2.resize(img8.astype(np.float32), (size, size), interpolation=cv2.INTER_AREA)).astype(np.uint8)


def render8(f, effect, preset, overrides):
    ov = {APP_TO_REF.get(k, k): v for k, v in overrides.items()}
    return R.to8_round(R.render(effect, f, preset, ov, interp="linear"))


def save_png(path: Path, rgb8: np.ndarray):
    # Plain RGB PNG, no ICC / gAMA / sRGB chunks: browsers then decode the exact values.
    Image.fromarray(rgb8, "RGB").save(path, optimize=True)


def write_goldens(out: Path, f, small: bool):
    """One golden per shader path from fields derived from the QUANTISED signals, float32 like the RGBA32F textures
    (appref.render.golden, fields shared), plus golden/index.json."""
    (out / "golden").mkdir(parents=True, exist_ok=True)
    index = []
    for stem, effect, preset, overrides in (GOLDENS_SMALL if small else GOLDENS_FULL):
        g = area_down(render8(f, effect, preset, overrides), GOLDEN_SIZE)
        save_png(out / "golden" / f"{stem}.png", g)
        index.append(dict(file=f"{stem}.png", effect=effect, preset=preset, overrides=overrides, size=GOLDEN_SIZE))
        print(f"  golden/{stem}.png")
    (out / "golden" / "index.json").write_text(json.dumps(index, indent=2) + "\n")


def load_fixture(out: Path):
    """The committed RawSignals of a fixture (what the browser loads): image.png, depth.u16, mask.u8."""
    img = np.asarray(Image.open(out / "image.png").convert("RGB"))
    n = img.shape[0]
    d16 = np.fromfile(out / "depth.u16", dtype="<u2").reshape(n, n)
    m8 = np.fromfile(out / "mask.u8", dtype=np.uint8).reshape(n, n)
    return img, d16 / 65535, m8 / 255


def goldens_only(name: str, small: bool):
    out = APP / "fixtures" / name
    if not (out / "meta.json").exists():
        sys.exit(f"{out}: no fixture there (run the full export first)")
    img, depth, mask = load_fixture(out)
    d, m = quantise(depth, mask)  # already quantised: a no-op, kept so both paths derive identically
    print(f"{name}: goldens from the committed fixture files")
    write_goldens(out, derive(img, d, m).as_float32(), small)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("photo", type=Path, nargs="?")
    ap.add_argument("name", nargs="?")
    ap.add_argument("--goldens", metavar="NAME", help="only re-render the goldens of an existing fixture (no models)")
    ap.add_argument("--examples", action="store_true", help="also write start-screen examples (CC0 photo only)")
    ap.add_argument("--small", action="store_true", help="only the 3 main goldens (moire, bands, topo)")
    args = ap.parse_args()

    if args.goldens:
        if args.photo or args.name or args.examples:
            ap.error("--goldens NAME takes no photo, name or --examples")
        return goldens_only(args.goldens, args.small)
    if not (args.photo and args.name):
        ap.error("photo and name are required (or --goldens NAME)")

    src = SOURCES.get(args.photo.name)
    if src is None:
        sys.exit(f"{args.photo.name}: not a known public-domain portrait (tools/portraits/SOURCES.md)")
    out = APP / "fixtures" / args.name
    (out / "golden").mkdir(parents=True, exist_ok=True)

    crop, box = crop_photo(args.photo)
    raw = so.compute(crop, depth_dtype="fp32", mask_dtype="fp32")
    print(f"{args.name}: crop {box['x']},{box['y']} {box['size']}px of {box['source_size']}; models {raw.meta['ms']} ms")

    save_png(out / "image.png", crop)
    # Quantise with np.round (never a floor cast); this is exactly what the browser reads back.
    d16 = np.round(np.clip(raw.depth, 0, 1) * 65535).astype("<u2")
    m8 = np.round(np.clip(raw.mask, 0, 1) * 255).astype(np.uint8)
    d16.tofile(out / "depth.u16")
    m8.tofile(out / "mask.u8")
    meta = dict(
        name=args.name,
        source_file=f"tools/portraits/{args.photo.name}",
        source_sha1=hashlib.sha1(args.photo.read_bytes()).hexdigest(),
        **src,
        crop=box,
        depthModel=f"{so.DA_REPO}@{so.DA_REV}:fp32 (onnxruntime CPU, 518, bicubic)",
        maskModel=f"{so.MODNET_REPO}@{so.MODNET_REV}:fp32 (onnxruntime CPU, 512, bilinear)",
    )
    (out / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")

    d, m = quantise(raw.depth, raw.mask)
    f = derive(crop, d, m).as_float32()
    write_goldens(out, f, args.small)

    if args.examples:
        ex = APP / "public" / "examples"
        ex.mkdir(parents=True, exist_ok=True)
        for effect, preset in EXAMPLES:
            img = area_down(render8(f, effect, preset, {}), 512)
            p = ex / f"{args.name}__{effect}-{preset}.webp"
            Image.fromarray(img, "RGB").save(p, "WEBP", quality=88, method=6)
            print(f"  {p.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
