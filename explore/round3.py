"""Round 3: moire with scene-depth separation + detail, brighter topo, cleaner Fourier, DINO colour with detail,
normal-map variants.

Usage: uv run round3.py signals/<stem> [...]   -> out/r3/<stem>/*.png and out/r3/<stem>_r3.png
"""
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from effects import N, OUT, SUNSET, ramp, sheet, shade, to8
from round2 import NAVY, CREAM, S, contour, dither, integrate_normals, on_bg, relief_depth, xx, yy

c255 = lambda c: np.array(c, np.float32) / 255


# ---------------- shared signals ----------------
def soft_mask(s, sigma=1.5):
    return gaussian_filter(s.mask, sigma)


def relief_detail(s, sigma=10):
    """High-frequency height detail from integrated Marigold normals, unit std inside the subject."""
    Z = integrate_normals(s.n)
    d = Z - gaussian_filter(Z, sigma)
    return d / (d[s.mask > 0.5].std() + 1e-8)


def lum_detail(s, sigma=6):
    d = s.lum - gaussian_filter(s.lum, sigma)
    return d / (d[s.mask > 0.5].std() + 1e-8)


def supersample(fn, k=2):
    """Evaluate a pattern function on a k x finer grid, then area-downsample: anti-aliased fine lines."""
    M = N * k
    Y, X = np.mgrid[0:M, 0:M].astype(np.float32) / k
    up = lambda a: cv2.resize(a.astype(np.float32), (M, M), interpolation=cv2.INTER_CUBIC)
    out = fn(X, Y, up)
    return cv2.resize(out.astype(np.float32), (N, N), interpolation=cv2.INTER_AREA)


# ---------------- moire ----------------
def _moire_fields(s, Ks=11.0, kd=0.12, kl=0.0, Kb=6.0):
    m = soft_mask(s)
    det = np.clip(gaussian_filter(relief_detail(s), 1.5), -2.5, 2.5)
    sub = s.eq * Ks + det * kd + np.clip(gaussian_filter(lum_detail(s), 1.0), -2.5, 2.5) * kl
    return m, sub, s.depth * Kb  # subject phase field, background (scene depth) phase field


def _grating(X, Y, f, lam, theta=0.0, tilt=0.015):
    u = Y * np.cos(theta) + X * np.sin(theta)
    v = X * np.cos(theta) - Y * np.sin(theta)
    g1 = np.sin(2 * np.pi * u / lam) > 0
    g2 = np.sin(2 * np.pi * (u / lam + v / lam * tilt + f)) > 0
    return (g1 & g2).astype(np.float32)


def moire_scene(s, lam=5.0):
    """One grating everywhere; phase = scene depth + extra detailed subject depth. Background gets few broad
    fringes, the face dense detailed ones, and the background is dimmed."""
    m, sub, bg = _moire_fields(s)

    def fn(X, Y, up):
        return _grating(X, Y, up(bg + m * sub), lam)

    v = supersample(fn)
    v *= 0.38 + 0.62 * m
    return ramp(v, [(0, NAVY), (1, CREAM)])


def moire_split(s, lam=5.0):
    """Subject: horizontal grating bent by detailed depth. Background: 60-degree grating bent by scene depth."""
    m, sub, bg = _moire_fields(s)

    def fn(X, Y, up):
        M = up(m)
        return M * _grating(X, Y, up(sub), lam) + (1 - M) * 0.5 * _grating(X, Y, up(bg), lam, np.pi / 3)

    return ramp(supersample(fn), [(0, NAVY), (1, CREAM)])


def moire_fine(s, lam=3.6):
    """Max detail: finer grating, relief + photo micro-detail in the phase, plain background (pure silhouette)."""
    m, sub, _ = _moire_fields(s, Ks=13, kd=0.18, kl=0.08)

    def fn(X, Y, up):
        return _grating(X, Y, up(sub), lam) * up(m)

    return ramp(supersample(fn), [(0, NAVY), (1, CREAM)])


def moire_duo(s, lam=5.0):
    """Like split, but colour does the separation: warm subject, cool background."""
    m, sub, bg = _moire_fields(s)
    vs = supersample(lambda X, Y, up: _grating(X, Y, up(sub), lam))
    vb = supersample(lambda X, Y, up: _grating(X, Y, up(bg), lam, np.pi / 3))
    warm = ramp(s.eq, [(0, (235, 110, 70)), (1, (255, 236, 205))])
    out = c255(NAVY) * (1 - vs[..., None]) + warm * vs[..., None]
    outb = c255((8, 22, 32)) * (1 - vb[..., None]) + c255((60, 150, 160)) * vb[..., None]
    return out * m[..., None] + outb * (1 - m[..., None])


# ---------------- topo, brighter ----------------
def _scene_contours(s, n=26, w=1.0):
    return contour(gaussian_filter(s.depth, 1.5) * n, w)


def topo_light(s, n=60):
    v = s.eq * n
    line = contour(v, 1.3) * np.where(np.round(v) % 5 == 0, 1.0, 0.65)
    ink = ramp(s.eq, [(0, (70, 25, 80)), (0.5, (175, 50, 60)), (1, (215, 105, 35))])
    bg = c255((243, 234, 216))
    sub = bg * (1 - line[..., None]) + ink * line[..., None]
    lb = _scene_contours(s)[..., None] * 0.28
    back = bg * (1 - lb) + c255((150, 140, 130)) * lb
    m = soft_mask(s)[..., None]
    return sub * m + back * (1 - m)


def topo_neon(s, n=55):
    v = s.eq * n
    line = contour(v, 1.5) * np.where(np.round(v) % 5 == 0, 1.0, 0.7)
    line = np.clip(line + gaussian_filter(line, 2.5) * 0.7, 0, 1.3)  # glow
    col = ramp(s.eq, [(0, (150, 110, 255)), (0.35, (255, 90, 140)), (0.7, (255, 170, 80)), (1, (255, 245, 215))])
    m = soft_mask(s)[..., None]
    lb = _scene_contours(s)[..., None] * 0.35
    back = c255((22, 20, 48)) + lb * c255((70, 170, 180))
    return np.clip(c255((22, 20, 48)) * (1 - line[..., None]) + col * line[..., None], 0, 1) * m + back * (1 - m)


def topo_bands(s, n=16):
    q = np.floor(s.eq * n) / n
    pastel = ramp(q, [(0, (120, 90, 150)), (0.35, (230, 130, 140)), (0.7, (250, 190, 140)), (1, (255, 244, 225))])
    out = pastel * (0.85 + 0.15 * shade(s.n))[..., None]
    out *= 1 - 0.55 * contour(s.eq * n, 0.9)[..., None]
    bg = c255((243, 234, 216))
    lb = _scene_contours(s)[..., None] * 0.25
    back = bg * (1 - lb) + c255((150, 140, 130)) * lb
    m = soft_mask(s)[..., None]
    return out * m + back * (1 - m)


# ---------------- Fourier, cleaner ----------------
def _clean(ch):
    return cv2.bilateralFilter(ch.astype(np.float32), 9, 0.08, 6)  # denoise, keep edges


def _mirror_fft(ch):
    """FFT of the image mirrored into a 2N x 2N tile: no wrap-around seam, so no cross-shaped artifacts."""
    p = np.pad(ch - ch.mean(), ((0, N), (0, N)), mode="symmetric")
    return np.fft.fft2(p)


def _phase_clean(ch, sigma=1.5):
    F = _mirror_fft(_clean(ch))
    r = np.abs(np.real(np.fft.ifft2(np.exp(1j * np.angle(F)))))[:N, :N]
    r = gaussian_filter(r, sigma)
    floor = np.median(r)  # phase-only images have a flat noise floor: remove it, keep the structure
    r = np.clip((r - floor) / (np.percentile(r, 99.4) - floor), 0, 1) ** 0.75
    return r * r * (3 - 2 * r)  # smoothstep: crisper, less haze


def fourier_rgb_clean(s):
    return np.dstack([_phase_clean(s.lum), _phase_clean(s.eq), _phase_clean(s.n[..., 0])]) ** 0.8


def fourier_rgb_sep(s):
    """Clean RGB phase image with the background pushed back using the subject mask."""
    m = soft_mask(s, 3)[..., None]
    return fourier_rgb_clean(s) * (0.3 + 0.8 * m)


def fourier_swap_clean(s):
    """Radially averaged (isotropic) amplitude spectrum of the photo + phase of the detailed relief depth."""
    Fp = _mirror_fft(_clean(s.lum))
    M = 2 * N
    fy, fx = np.meshgrid(np.fft.fftfreq(M), np.fft.fftfreq(M), indexing="ij")
    rb = (np.hypot(fx, fy) * M).astype(int)
    prof = np.bincount(rb.ravel(), np.abs(Fp).ravel()) / (np.bincount(rb.ravel()) + 1e-9)
    A = prof[rb] * np.exp(-((np.hypot(fx, fy) / 0.12) ** 2))
    P = np.angle(_mirror_fft(relief_depth(s)))
    r = np.real(np.fft.ifft2(A * np.exp(1j * P)))[:N, :N]
    r = gaussian_filter(r, 1.0)
    r = np.clip((r - np.percentile(r, 1)) / (np.percentile(r, 99.5) - np.percentile(r, 1)), 0, 1)
    return ramp(r, SUNSET)


# ---------------- DINO colour + detail ----------------
def _lab_merge(L01, rgb_colour, chroma=1.25):
    """Lightness from one source (0..1), colour (a,b) from another."""
    lab = cv2.cvtColor(np.clip(rgb_colour, 0, 1).astype(np.float32), cv2.COLOR_RGB2Lab)
    lab[..., 0] = np.clip(L01, 0, 1) * 100
    lab[..., 1:] *= chroma
    return np.clip(cv2.cvtColor(lab, cv2.COLOR_Lab2RGB), 0, 1)


def _clahe01(a, clip=2.0):
    return cv2.createCLAHE(clipLimit=clip, tileGridSize=(8, 8)).apply((np.clip(a, 0, 1) * 65535).astype(np.uint16)) / 65535


def dino_photo(s):
    """The photo's own light and detail, re-coloured by what DINOv2 'sees'."""
    L = 0.12 + 0.85 * _clahe01(s.lum)
    out = _lab_merge(L, s.dino_rgb())
    m = soft_mask(s)[..., None]
    return out * m + (s.depth * 0.35)[..., None] * (1 - m)  # dim scene depth behind


def dino_relief(s):
    """Detailed relief depth as lightness, DINO as colour."""
    out = _lab_merge(0.1 + 0.85 * relief_depth(s), s.dino_rgb(), 1.35)
    return out * soft_mask(s)[..., None]


def dino_segments(s, k=10):
    """k-means on the 6 DINO feature components: flat AI-segmentation regions, shaded by the photo."""
    feats = s.dino.reshape(-1, 6).astype(np.float32)
    feats = (feats - feats.mean(0)) / (feats.std(0) + 1e-6)
    m = s.mask.reshape(-1) > 0.5
    rng = np.random.default_rng(0)
    sample = feats[m][rng.choice(m.sum(), min(60000, m.sum()), replace=False)]
    _, _, C = cv2.kmeans(sample, k, None, (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 50, 1e-3), 3,
                         cv2.KMEANS_PP_CENTERS)
    lab = ((feats[:, None, :] - C[None]) ** 2).sum(2).argmin(1).reshape(N, N).astype(np.uint8)
    lab = cv2.medianBlur(lab, 7)
    rgb = s.dino_rgb()
    cols = np.array([rgb[lab == i].mean(0) if (lab == i).any() else np.zeros(3) for i in range(k)])
    flat = cols[lab]
    L = 0.25 + 0.7 * np.floor(_clahe01(gaussian_filter(s.lum, 1.5)) * 4) / 4  # 4-level posterised light
    out = _lab_merge(L, flat, 1.4)
    edge = cv2.morphologyEx(lab, cv2.MORPH_GRADIENT, np.ones((3, 3))) > 0
    out[edge] *= 0.15
    return out * soft_mask(s)[..., None]


def dino_moire2(s):
    m, sub, bg = _moire_fields(s)
    v = supersample(lambda X, Y, up: _grating(X, Y, up(bg + m * sub), 5.0))
    return s.dino_rgb() * (0.15 + 0.95 * v)[..., None] * (0.35 + 0.65 * m)[..., None]


# ---------------- normal map variants ----------------
def _nm(s):
    return s.n * 0.5 + 0.5


def normal_soft(s, desat=0.45):
    c = _nm(s)
    g = c.mean(2, keepdims=True)
    c = (c * (1 - desat) + g * desat) ** 1.1
    m = soft_mask(s)[..., None]
    return c * m + c * 0.3 * (1 - m)  # background normals kept, but dim


def normal_palette(s):
    """Surface direction -> position on a looping sunset palette; facing-camera -> brightness."""
    az = (np.arctan2(s.n[..., 1], s.n[..., 0]) / (2 * np.pi)) % 1.0
    loop = [(0, (40, 30, 90)), (0.2, (150, 50, 120)), (0.4, (245, 110, 80)), (0.6, (255, 210, 140)),
            (0.8, (70, 160, 170)), (1, (40, 30, 90))]
    tilt = np.clip(1 - s.n[..., 2], 0, 1) ** 0.6
    col = ramp(az, loop) * tilt[..., None] + c255(CREAM) * (1 - tilt[..., None]) * 0.9
    return on_bg(col * (0.55 + 0.45 * shade(s.n))[..., None], s.mask, NAVY)


def normal_facets(s, k=16):
    """Quantise surface directions to k clusters: the face as a faceted crystal."""
    m = s.mask.reshape(-1) > 0.5
    n = s.n.reshape(-1, 3).astype(np.float32)
    rng = np.random.default_rng(1)
    sample = n[m][rng.choice(m.sum(), min(60000, m.sum()), replace=False)]
    _, _, C = cv2.kmeans(sample, k, None, (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 50, 1e-3), 3,
                         cv2.KMEANS_PP_CENTERS)
    lab = (n @ C.T).argmax(1).reshape(N, N).astype(np.uint8)
    lab = cv2.medianBlur(lab, 9)
    Cn = C / np.linalg.norm(C, axis=1, keepdims=True)
    fn = Cn[lab]
    c = fn * 0.5 + 0.5
    c = c * 0.6 + c.mean(2, keepdims=True) * 0.4
    out = c * (0.55 + 0.6 * shade(fn))[..., None]
    edge = cv2.morphologyEx(lab, cv2.MORPH_GRADIENT, np.ones((3, 3))) > 0
    out[edge] = out[edge] * 0.6 + 0.4
    return on_bg(out, s.mask, NAVY)


def normal_dither(s):
    c = normal_soft(s, 0.25)
    return np.dstack([dither(c[..., i], 2, 2) for i in range(3)]) * (0.25 + 0.75 * soft_mask(s))[..., None]


EFFECTS = [moire_scene, moire_split, moire_fine, moire_duo,
           topo_light, topo_neon, topo_bands,
           fourier_rgb_clean, fourier_rgb_sep, fourier_swap_clean,
           dino_photo, dino_relief, dino_segments, dino_moire2,
           normal_soft, normal_palette, normal_facets, normal_dither]


def run(d: Path):
    s = S(d)
    od = OUT / "r3" / d.name
    od.mkdir(parents=True, exist_ok=True)
    tiles = [("photo", to8(s.img))]
    for fx in EFFECTS:
        rgb8 = to8(fx(s))
        Image.fromarray(rgb8).save(od / f"{fx.__name__}.png")
        tiles.append((fx.__name__, rgb8))
    sheet(tiles, cols=5, tile=420, path=OUT / "r3" / f"{d.name}_r3.png")
    print("sheet:", d.name, flush=True)


if __name__ == "__main__":
    for a in sys.argv[1:]:
        run(Path(a))
