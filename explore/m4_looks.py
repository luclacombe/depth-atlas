"""M4: the 28 looks of round2.py, rendered from browser-feasible signals (no Marigold, no DA-V2 Large, no torch DINO).

Signals (all from the ONNX files the browser bench measured, run here on onnxruntime CPU):
  depth   DA-V2 Small fp32 (v0)        mask  BiRefNet_lite 1024 WebGPU-patched export (whole scene if < 1 % subject)
  normals depth-derived (v0 derive: blur(ds,1.5), k 500) | MoGe-2 ViT-S | Marigold (reference only, not browser)
  dino    DINOv2-small at 518 (37 x 37 patches) | 1022 (73 x 73) | DINOv3-S/16 at 1024 (64 x 64);
          PCA over subject patches -> 6 components, bicubic to 1024, guided filter with luminance (as the lab)
  fft     numpy (the browser JS FFT is timed separately: ~50 ms per 2D transform at 1024)

usage:
  uv run python m4_looks.py sheet          -> the contact sheet (fishmonger + 3 scenes), research/m4/looks.webp
  uv run python m4_looks.py normals        -> clay looks with the three normal sources (local sheet)
  uv run python m4_looks.py dino           -> DINO looks with the feature variants (local sheet)
"""
from __future__ import annotations

import sys

import cv2
import numpy as np
from PIL import Image, ImageDraw

import round2 as L
from appref import derive as D
from m4_photos import REPO, crop
from m4_sheets import FONT, SHEETS, SIG, grid

N = 1024


def load(ph, key, field):
    return np.load(SIG / ph / f"{key}.npz")[field]


def dino_fields(ph, key, mask, lum, k=6):
    """Browser recipe: single pass, PCA on subject patches, bicubic, guided filter (r 8) with luminance."""
    f = load(ph, key, "feats")
    g = f.shape[0]
    m = cv2.resize(mask, (g, g), interpolation=cv2.INTER_AREA).reshape(-1) > 0.5
    X = f.reshape(-1, f.shape[-1])
    if m.sum() < k + 1:
        m[:] = True
    mu = X[m].mean(0)
    _, _, Vt = np.linalg.svd(X[m] - mu, full_matrices=False)
    c = ((X - mu) @ Vt[:k].T).reshape(g, g, k).astype(np.float32)
    up = np.dstack([cv2.resize(c[..., i], (N, N), interpolation=cv2.INTER_CUBIC) for i in range(k)])
    gd = np.dstack([L.guided(lum.astype(np.float32), up[..., i]) for i in range(k)])
    return gd, up


class S2(L.S):
    """round2.S with browser signals. normals: 'depth' | 'moge' | 'marigold'. dino: signal key."""

    def __init__(self, ph, normals="depth", dino="dinov2s_fp32"):
        self.d = None
        self.img = crop(ph).astype(np.float32) / 255
        mask = load(ph, "birefnet_lite1024w_fp16", "mask")
        self.fallback = (mask > 0.5).mean() < 0.01
        self.mask = np.ones_like(mask) if self.fallback else mask
        self.depth = load(ph, "dav2s_fp32", "depth")
        self.lum = self.img @ np.array([0.299, 0.587, 0.114], np.float32)
        m = self.mask > 0.5
        lo, hi = np.percentile(self.depth[m], [2, 99.8])
        self.ds = np.clip((self.depth - lo) / (hi - lo + 1e-8), 0, 1)
        srt = np.sort(self.ds[m])
        self.eq = np.clip(0.7 * np.searchsorted(srt, self.ds) / len(srt) + 0.3 * self.ds, 0, 1)
        if normals == "depth":
            self.n = D.normals_from_ds(self.ds).astype(np.float32)
        elif normals == "moge":
            self.n = load(ph, "moge2s_fp32", "normals")
        else:
            self.n = load(ph, "marigold", "normals")
        self._dino = dino_fields(ph, dino, self.mask, self.lum)


LOOKS = [L.raw_scene_hd, L.raw_subject_hd, L.raw_relief, L.normal_map, L.clay_hd, L.topo_hd, L.terrain_hd,
         L.bayer_hd, L.sunset_hd, L.dino_hd, L.dino_texture, L.dino_blocks, L.moire_hd, L.clay_studio, L.clay_chrome,
         L.clay_foil, L.clay_scan, L.clay_engraved, L.clay_dino, L.clay_dither, L.clay_xray, L.moire_radial,
         L.moire_rgb, L.fourier_rgb, L.fourier_swap, L.fourier_bandpass, L.dino_moire, L.dino_topo]


# ---- new-look prototypes from the M4 models (not in the lab) ----
def new_ink(s):
    """TEED edges (0.2 MB model) as ink on paper, heavier where the subject is closer."""
    e = np.clip(s.edges * 1.6, 0, 1) * (0.35 + 0.65 * s.eq) * np.clip(s.mask + 0.25, 0, 1)
    return L.ramp(1 - e, [(0, (20, 18, 30)), (1, (244, 236, 220))])


def new_ink_topo(s, n=40):
    """TEED edges over depth contour lines: an engraving that follows the form."""
    c = L.contour(s.eq * n, 0.9) * 0.55 * s.mask
    e = np.clip(s.edges * 1.4, 0, 1)
    v = np.clip(np.maximum(c, e), 0, 1)
    return L.ramp(v, [(0, (13, 17, 23)), (0.6, (230, 90, 60)), (1, (255, 236, 200))])


NEW = [new_ink, new_ink_topo]


def contact_sheet(photos=("fishmonger", "cat", "lighthouse", "sunflower"), t=128, cols=11):
    """One block per photo: the photo + 28 lab looks + 2 new prototypes, labelled; webp <= 1 MB."""
    blocks = []
    for ph in photos:
        s = S2(ph)
        e = load(ph, "teed_fp32", "edges")  # this export's floor is ~0.44, not 0: stretch p50..p99.5 to 0..1
        lo, hi = np.percentile(e, [50, 99.5])
        s.edges = np.clip((e - lo) / (hi - lo + 1e-8), 0, 1)
        tiles = [("photo: " + ph, s.img)] + [(fx.__name__, fx(s)) for fx in LOOKS + NEW]
        blocks.append(tiles)
        print("rendered", ph, flush=True)
    rows_per = int(np.ceil(len(blocks[0]) / cols))
    lab = 14
    W, H = cols * t, len(blocks) * (rows_per * (t + lab) + 6)
    im = Image.new("RGB", (W, H), (13, 17, 23))
    d = ImageDraw.Draw(im)
    from PIL import ImageFont
    try:
        font = ImageFont.truetype("/System/Library/Fonts/Supplemental/Arial.ttf", 11)
    except OSError:
        font = FONT
    y0 = 0
    for tiles in blocks:
        for i, (name, a) in enumerate(tiles):
            r, c = divmod(i, cols)
            x, y = c * t, y0 + r * (t + lab)
            a8 = (np.clip(a if a.ndim == 3 else np.dstack([a] * 3), 0, 1) * 255).astype(np.uint8)
            im.paste(Image.fromarray(a8).resize((t - 2, t - 2), Image.LANCZOS), (x + 1, y + lab))
            d.text((x + 2, y + 1), name, fill=(220, 225, 230), font=font)
        y0 += rows_per * (t + lab) + 6
    out = REPO / "research/m4/looks.webp"
    out.parent.mkdir(parents=True, exist_ok=True)
    q = 82
    while True:
        im.save(out, "WEBP", quality=q, method=6)
        if out.stat().st_size <= 1_000_000 or q < 40:
            break
        q -= 6
    print(out, out.stat().st_size // 1024, "KB", im.size, "q", q)


def normals_sheet(photos=("fishmonger", "cat", "boots", "sunflower")):
    looks = [L.normal_map, L.clay_hd, L.clay_chrome, L.clay_studio, L.raw_relief]
    rows = []
    for ph in photos:
        for nm in ("depth", "moge", "marigold"):
            try:
                s = S2(ph, normals=nm)
            except FileNotFoundError:
                continue
            rows.append([(f"{ph} normals: {nm}", s.img)] + [(fx.__name__, fx(s)) for fx in looks])
    grid(rows, t=240, path=SHEETS / "normals.png")


def dino_sheet(photos=("fishmonger", "cat", "lighthouse")):
    looks = [L.dino_hd, L.dino_texture, L.dino_topo, L.clay_dino]
    rows = []
    for ph in photos:
        for key in ("dinov2s_fp32", "dinov2s_fp32_1022", "dinov3s_fp32", "dinov3s_fp32_1024"):
            s = S2(ph, dino=key)
            rows.append([(f"{ph} {key}", s.img)] + [(fx.__name__, fx(s)) for fx in looks])
    grid(rows, t=240, path=SHEETS / "dino.png")


if __name__ == "__main__":
    {"sheet": contact_sheet, "normals": normals_sheet, "dino": dino_sheet}[sys.argv[1]]()
