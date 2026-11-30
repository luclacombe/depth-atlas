"""Weird maths / ML vision / pattern / noise variants.

Usage: uv run weird.py <signals/stem> [...]
Writes out/<stem>/<effect>.png and out/<stem>_weird.png
"""
import sys
from pathlib import Path

import cv2
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

from effects import N, OUT, SUNSET, fbm, grey, load, normals, ramp, sheet, shade, subject_depth, to8

dev = "mps" if torch.backends.mps.is_available() else "cpu"
lum_of = lambda img: img @ np.array([0.299, 0.587, 0.114], np.float32)


# 1. Gray-Scott reaction-diffusion: Turing patterns whose feed rate follows the photo's luminance
def reaction_diffusion(img, depth, mask, size=512, steps=7000):
    lum = cv2.resize(gaussian_filter(lum_of(img), 3), (size, size))
    m = cv2.resize(mask, (size, size))
    lo, hi = np.percentile(lum[m > 0.5], [3, 97])
    t = np.clip((lum - lo) / (hi - lo), 0, 1)  # local contrast so light/dark regions get different patterns
    # dark -> dense labyrinth (F~0.03), light -> sparse spots / empty (F~0.075)
    Fr = np.where(m > 0.5, 0.028 + 0.05 * t, 0.1).astype(np.float32)
    rng = np.random.default_rng(0)
    U = np.ones((size, size), np.float32)
    V = ((rng.random((size, size)) > 0.985) & (m > 0.5)).astype(np.float32) * 0.5
    U, V, Fr = (torch.tensor(a, device=dev)[None, None] for a in (U, V, Fr))
    k = torch.tensor([[0.05, 0.2, 0.05], [0.2, -1, 0.2], [0.05, 0.2, 0.05]], device=dev)[None, None]
    lap = lambda X: F.conv2d(F.pad(X, (1, 1, 1, 1), mode="replicate"), k)
    K = 0.0605
    for _ in range(steps):
        uvv = U * V * V
        U = U + (1.0 * lap(U) - uvv + Fr * (1 - U))
        V = V + (0.5 * lap(V) + uvv - (Fr + K) * V)
    v = V[0, 0].cpu().numpy()
    v = cv2.resize(v, (N, N), interpolation=cv2.INTER_CUBIC)
    v = np.clip(v / (v.max() + 1e-6), 0, 1)
    return ramp(v, SUNSET)


# 2. Line integral convolution: noise smeared along the photo's edge-tangent field (structure tensor)
def lic(img, depth, mask, steps=24):
    lum = gaussian_filter(lum_of(img), 2)
    gx, gy = cv2.Sobel(lum, cv2.CV_32F, 1, 0), cv2.Sobel(lum, cv2.CV_32F, 0, 1)
    Jxx, Jyy, Jxy = (gaussian_filter(a, 6) for a in (gx * gx, gy * gy, gx * gy))
    ang = 0.5 * np.arctan2(2 * Jxy, Jxx - Jyy) + np.pi / 2  # tangent = perpendicular to gradient
    vx, vy = np.cos(ang).astype(np.float32), np.sin(ang).astype(np.float32)
    noise = (np.random.default_rng(1).random((N, N)) > 0.5).astype(np.float32)
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    acc = noise.copy()
    for sgn in (1, -1):
        px, py = xx.copy(), yy.copy()
        for _ in range(steps):
            sx = cv2.remap(vx, px, py, cv2.INTER_LINEAR)
            sy = cv2.remap(vy, px, py, cv2.INTER_LINEAR)
            px, py = px + sgn * sx, py + sgn * sy
            acc += cv2.remap(noise, px, py, cv2.INTER_LINEAR)
    t = acc / (2 * steps + 1)
    t = np.clip((t - 0.5) * 3.5 + 0.5, 0, 1)
    return img * (0.35 + 0.9 * t[..., None])


# 3. DINOv2 feature PCA: how a vision transformer "sees" the face, top-3 principal components as RGB
_dino = None


def dino_pca(img, depth, mask, res=896):
    global _dino
    from transformers import AutoModel

    if _dino is None:
        _dino = AutoModel.from_pretrained("facebook/dinov2-base").to(dev).eval()
    x = cv2.resize(img, (res, res), interpolation=cv2.INTER_AREA)
    x = (x - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
    x = torch.tensor(x.transpose(2, 0, 1)[None], dtype=torch.float32, device=dev)
    with torch.no_grad():
        f = _dino(pixel_values=x).last_hidden_state[0, 1:].cpu().numpy()
    g = res // 14
    m = cv2.resize(mask, (g, g), interpolation=cv2.INTER_AREA).reshape(-1) > 0.5
    fg = f[m]
    fg = fg - fg.mean(0)
    _, _, Vt = np.linalg.svd(fg, full_matrices=False)
    p = (f - f[m].mean(0)) @ Vt[:3].T
    lo, hi = np.percentile(p[m], [2, 98], axis=0)
    p = np.clip((p - lo) / (hi - lo), 0, 1).reshape(g, g, 3)
    p = cv2.resize(p.astype(np.float32), (N, N), interpolation=cv2.INTER_CUBIC)
    return p * mask[..., None]


# 4. SLIC superpixels: k-means-in-xy+colour clustering into a flat mosaic
def superpixels(img, depth, mask):
    from skimage.segmentation import find_boundaries, slic

    lab = slic(img, n_segments=700, compactness=12, start_label=0)
    out = np.zeros_like(img)
    for l in range(lab.max() + 1):
        out[lab == l] = img[lab == l].mean(0)
    out[find_boundaries(lab)] *= 0.25
    return out


# 5. Weighted Voronoi stained glass: more cells where there are more edges
def voronoi_glass(img, depth, mask, n=2200):
    lum = lum_of(img)
    e = np.hypot(cv2.Sobel(lum, cv2.CV_32F, 1, 0), cv2.Sobel(lum, cv2.CV_32F, 0, 1))
    w = (gaussian_filter(e, 4) + 0.03) * (0.25 + mask)
    w = (w / w.sum()).ravel()
    idx = np.random.default_rng(2).choice(N * N, n, replace=False, p=w)
    pts = np.stack(np.unravel_index(idx, (N, N)), 1)
    yy, xx = np.mgrid[0:N, 0:N]
    _, lab = cKDTree(pts).query(np.stack([yy.ravel(), xx.ravel()], 1))
    lab = lab.reshape(N, N)
    cols = np.zeros((n, 3))
    np.add.at(cols, lab.ravel(), img.reshape(-1, 3))
    cols /= np.bincount(lab.ravel(), minlength=n)[:, None] + 1e-6
    out = cols[lab] * (0.6 + 0.5 * shade(normals(subject_depth(depth, mask), 400))[..., None])
    edge = (np.diff(lab, axis=0, prepend=lab[:1]) != 0) | (np.diff(lab, axis=1, prepend=lab[:, :1]) != 0)
    out[cv2.dilate(edge.astype(np.uint8), np.ones((3, 3))) > 0] = 0.05
    return out


# 6. Moiré: two line gratings, one phase-shifted by depth; the interference fringes are depth contours
def moire(img, depth, mask, lam=7.0, K=9.0):
    ds = gaussian_filter(subject_depth(depth, mask) * mask, 1.5)
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    g1 = np.sin(2 * np.pi * yy / lam) > 0
    g2 = np.sin(2 * np.pi * (yy / lam + xx / lam * 0.02 + ds * K)) > 0
    out = (g1 & g2).astype(np.float32)
    return ramp(out, [(0, (10, 10, 30)), (1, (240, 230, 210))])


# 7. Spiral line: one Archimedean spiral, thicker where the photo is darker
def spiral(img, depth, mask, turns=70):
    lum = gaussian_filter(lum_of(img), 1.5)
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32) - N / 2
    r, th = np.hypot(xx, yy), np.arctan2(yy, xx)
    spacing = (N / 2) / turns
    ph = (r / spacing - th / (2 * np.pi)) % 1.0
    thick = np.clip((1 - lum) * 0.95, 0.04, 0.95)
    line = np.clip((thick / 2 - np.abs(ph - 0.5)) * spacing + 0.5, 0, 1)  # anti-aliased
    line[r > N / 2] = 0
    col = ramp(subject_depth(depth, mask), SUNSET)
    bg = np.array([0.97, 0.95, 0.9])
    return col * line[..., None] + bg * (1 - line[..., None])


# 8. Phase-only Fourier reconstruction: throw away all amplitude, keep only phase -> ghostly edges
def fourier_phase(img, depth, mask):
    lum = lum_of(img)
    Fq = np.fft.fft2(lum - lum.mean())
    rec = np.real(np.fft.ifft2(np.exp(1j * np.angle(Fq))))
    rec = gaussian_filter(np.abs(rec), 1.5)
    rec = np.clip(rec / np.percentile(rec, 99.5), 0, 1) ** 0.55
    return ramp(rec, [(0, (5, 5, 20)), (0.5, (60, 40, 120)), (0.8, (240, 120, 80)), (1, (255, 250, 230))])


# 9. Truchet tiles: quarter-circle arcs, orientation from depth slope, thickness from darkness
def truchet(img, depth, mask, cell=22):
    lum = lum_of(img)
    ds = gaussian_filter(subject_depth(depth, mask), 4)
    gy, gx = np.gradient(ds)
    canvas = np.full((N, N, 3), 240, np.uint8)
    h = cell // 2
    for y in range(0, N, cell):
        for x in range(0, N, cell):
            cy, cx = min(y + h, N - 1), min(x + h, N - 1)
            t = int(1 + (1 - lum[cy, cx]) * cell * 0.38)
            c = tuple(int(v * 255) for v in ramp(np.array([ds[cy, cx] * mask[cy, cx]]), SUNSET)[0, 0])
            if gx[cy, cx] * gy[cy, cx] > 0:
                arcs = [((x, y), 0), ((x + cell, y + cell), 180)]
            else:
                arcs = [((x + cell, y), 90), ((x, y + cell), 270)]
            for ctr, a in arcs:
                cv2.ellipse(canvas, ctr, (h, h), a, 0, 90, c, t, cv2.LINE_AA)
    return canvas.astype(np.float32) / 255


# 10. Flow lines: thousands of streamlines tracing the depth isolines, bent by noise
def flow_lines(img, depth, mask, n=3500, length=70):
    ds = gaussian_filter(subject_depth(depth, mask), 5)
    gy, gx = np.gradient(ds)
    nz = (fbm(7, base=3) - 0.5) * 2 * np.pi * 0.6
    ang = np.arctan2(gx, -gy) + nz
    rng = np.random.default_rng(3)
    canvas = np.full((N, N, 3), (14, 10, 26), np.uint8)
    for _ in range(n):
        x, y = rng.random() * N, rng.random() * N
        if mask[int(y), int(x)] < 0.5 and rng.random() > 0.15:
            continue
        pts = []
        for _ in range(length):
            if not (0 <= x < N and 0 <= y < N):
                break
            pts.append((x, y))
            a = ang[int(y), int(x)]
            x, y = x + 2 * np.cos(a), y + 2 * np.sin(a)
        if len(pts) > 3:
            sx, sy = pts[0]
            c = ramp(np.array([ds[int(sy), int(sx)] * mask[int(sy), int(sx)]]), SUNSET)[0, 0]
            cv2.polylines(canvas, [np.array(pts, np.int32)], False, tuple(int(v * 255) for v in c), 1, cv2.LINE_AA)
    return canvas.astype(np.float32) / 255


# 11. Pixel sort: columns sorted by brightness wherever the subject is near (depth threshold)
def pixel_sort(img, depth, mask, thr=0.35):
    ds = subject_depth(depth, mask) * mask
    lum = lum_of(img)
    out = img.copy()
    for x in range(N):
        on = ds[:, x] > thr
        if not on.any():
            continue
        edges = np.flatnonzero(np.diff(np.r_[0, on.astype(int), 0]))
        for a, b in zip(edges[::2], edges[1::2]):
            order = np.argsort(lum[a:b, x])
            out[a:b, x] = img[a:b, x][order]
    return out


# 12. XDoG ink over Kuwahara paint on a flat background (v1 "ink + paint")
def ink_paint(img, depth, mask, r=6):
    means, vars_ = [], []
    for dy, dx in ((0, 0), (0, r), (r, 0), (r, r)):
        sh = np.roll(img, (dy, dx), (0, 1))
        m = cv2.blur(sh, (r + 1, r + 1))
        v = cv2.blur(lum_of(sh) ** 2, (r + 1, r + 1)) - lum_of(m) ** 2
        means.append(m)
        vars_.append(v)
    best = np.argmin(np.stack(vars_), 0)
    paint = np.choose(best[..., None], means)
    lum = lum_of(img)
    g1, g2 = gaussian_filter(lum, 1.0), gaussian_filter(lum, 1.6)
    D = g1 - 0.98 * g2
    ink = np.where(D > -0.005, 1.0, 1 + np.tanh(120 * (D + 0.005)))
    out = paint * ink[..., None]
    bg = np.array([0.96, 0.62, 0.38])
    return out * mask[..., None] + bg * (1 - mask[..., None])


WEIRD = [reaction_diffusion, lic, dino_pca, superpixels, voronoi_glass, moire,
         spiral, fourier_phase, truchet, flow_lines, pixel_sort, ink_paint]


def run(sig: Path):
    img, depth, mask = load(sig)
    od = OUT / sig.name
    od.mkdir(parents=True, exist_ok=True)
    tiles = [("photo", to8(img))]
    for fx in WEIRD:
        rgb8 = to8(fx(img, depth, mask))
        Image.fromarray(rgb8).save(od / f"{fx.__name__}.png")
        tiles.append((fx.__name__, rgb8))
        print(" ", fx.__name__, flush=True)
    sheet(tiles, path=OUT / f"{sig.name}_weird.png")
    print("sheet:", OUT / f"{sig.name}_weird.png")


if __name__ == "__main__":
    for s in sys.argv[1:]:
        run(Path(s))
