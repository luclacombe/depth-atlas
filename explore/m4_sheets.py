"""M4 diagnostic sheets: masks, depth, normals side by side per photo (local, under spikes/m4-models/out/sheets).

usage: uv run python m4_sheets.py masks|depth|normals
"""
from __future__ import annotations

import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFont

from m4_photos import OUT, PHOTOS, crop

SIG = OUT / "signals"
SHEETS = OUT / "sheets"
try:
    FONT = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf", 15)
except OSError:
    FONT = ImageFont.load_default()


def load(photo: str, key: str) -> dict:
    return dict(np.load(SIG / photo / f"{key}.npz"))


def to8(a):
    return (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)


def tile(a, t):
    if a.ndim == 2:
        a = np.dstack([a] * 3)
    return Image.fromarray(to8(a) if a.dtype != np.uint8 else a).resize((t, t), Image.LANCZOS)


def grid(rows: list[list[tuple[str, np.ndarray]]], t=220, path=None):
    nc = max(len(r) for r in rows)
    pad = 20
    im = Image.new("RGB", (nc * t, len(rows) * (t + pad)), (16, 16, 20))
    d = ImageDraw.Draw(im)
    for i, r in enumerate(rows):
        for j, (lab, a) in enumerate(r):
            im.paste(tile(a, t), (j * t, i * (t + pad) + pad))
            d.text((j * t + 4, i * (t + pad) + 2), lab, fill=(230, 230, 230), font=FONT)
    if path:
        path.parent.mkdir(parents=True, exist_ok=True)
        im.save(path)
    return im


def masks():
    keys = ["modnet_fp32", "isnet_fp32", "birefnet_lite_fp32", "birefnet_lite512_fp16", "birefnet_lite1024w_fp16",
            "ben2_fp16", "rmbg14_fp16", "birefnet_fp16", "moge2s_fp32"]
    rows = []
    for ph in PHOTOS:
        img = crop(ph)
        r = [(ph, img)]
        for k in keys:
            f = SIG / ph / f"{k}.npz"
            if f.exists():
                z = np.load(f)
                m = z["mask"] if "mask" in z else None
                if m is not None:
                    r.append((k.replace("_fp32", "").replace("_fp16", " fp16"), m))
        rows.append(r)
    grid(rows, path=SHEETS / "masks.png")


def depth():
    keys = ["dav2s_fp32", "dads_fp32", "da3s_fp32", "metric3ds_fp32", "moge2s_fp32", "dav2b_fp16"]
    rows = []
    for ph in PHOTOS:
        r = [(ph, crop(ph))]
        for k in keys:
            f = SIG / ph / f"{k}.npz"
            if f.exists():
                r.append((k, np.load(f)["depth"]))
        rows.append(r)
    grid(rows, path=SHEETS / "depth.png")


if __name__ == "__main__":
    {"masks": masks, "depth": depth}[sys.argv[1]]()
