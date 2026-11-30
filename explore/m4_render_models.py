"""M4: judge models the M0 way, by rendering the shipped effects (appref = the app's Python twin).

usage: uv run python m4_render_models.py depth|masks
  depth: rows = photos, cols = depth models (mask fixed to BiRefNet_lite fp32), one sheet per effect
  masks: rows = photos, cols = mask models (depth fixed to DA-V2 Small fp32), topo mono and bands muted
Writes spikes/m4-models/out/sheets/render_<what>_<effect>.png
"""
from __future__ import annotations

import sys

import numpy as np

from appref import derive as D
from appref import render as R
from m4_photos import PHOTOS, crop
from m4_sheets import SHEETS, SIG, grid

EFFECTS = [("topo", "mono"), ("moire", "sunset"), ("bands", "muted")]


def sig(ph, key, field):
    return np.load(SIG / ph / f"{key}.npz")[field]


def fields(ph, depth_key, mask_key, normals=False):
    img = crop(ph)
    depth = sig(ph, depth_key, "depth")
    mask = sig(ph, mask_key, "mask")
    n = None
    if normals:
        z = np.load(SIG / ph / f"{depth_key}.npz")
        n = z["normals"] if "normals" in z else None
    return D.derive(img, depth, mask, normal=n)


def sheet(cols: list[tuple[str, str, str]], name: str, effects=EFFECTS):
    for eff, preset in effects:
        rows = []
        for ph in PHOTOS:
            r = [(ph, crop(ph))]
            for label, dk, mk in cols:
                try:
                    f = fields(ph, dk, mk)
                    r.append((label, np.clip(R.render(eff, f, preset), 0, 1)))
                except FileNotFoundError:
                    pass
            rows.append(r)
        grid(rows, t=300, path=SHEETS / f"render_{name}_{eff}.png")
        print("wrote", eff)


if __name__ == "__main__":
    what = sys.argv[1]
    if what == "depth":
        m = "birefnet_lite_fp32"
        sheet([("v0: dav2s + modnet", "dav2s_fp32", "modnet_fp32")] +
              [(k, k, m) for k in ["dav2s_fp32", "dads_fp32", "da3s_fp32", "metric3ds_fp32", "moge2s_fp32",
                                   "dav2b_fp16"]], "depth")
    elif what == "masks":
        d = "dav2s_fp32"
        sheet([(k, d, k) for k in ["modnet_fp32", "birefnet_lite_fp16", "birefnet_fp16", "ben2_fp16", "isnet_fp32",
                                   "rmbg14_fp16"]], "masks", effects=[("topo", "mono"), ("bands", "muted")])
