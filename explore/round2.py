"""Round 2: HD versions of the favourites, clay + processing, more DINO / moire / Fourier weirdness.

Needs signals from extract.py + extract2.py (depth_hd.npy, normals.npy).
Usage: uv run round2.py signals/<stem> [...]   -> out/r2/<stem>/*.png and out/r2/<stem>_r2.png
"""
import sys
from pathlib import Path

import cv2
import numpy as np
import torch
from matplotlib.colors import hsv_to_rgb
from PIL import Image
from scipy.ndimage import gaussian_filter

from effects import N, OUT, SUNSET, ramp, sheet, shade, to8

dev = "mps" if torch.backends.mps.is_available() else "cpu"
NAVY, CREAM = (14, 12, 34), (248, 236, 214)


# ---------------- signals ----------------
class S:
    """All signals for one photo."""

    def __init__(self, d: Path):
        self.d = d
        self.img = np.asarray(Image.open(d / "image.png").convert("RGB")).astype(np.float32) / 255
        self.mask = np.asarray(Image.open(d / "mask.png")).astype(np.float32) / 255
        self.depth = np.load(d / "depth_hd.npy")
        self.n = np.load(d / "normals.npy")
        self.lum = self.img @ np.array([0.299, 0.587, 0.114], np.float32)
        m = self.mask > 0.5
        lo, hi = np.percentile(self.depth[m], [2, 99.8])
        self.ds = np.clip((self.depth - lo) / (hi - lo + 1e-8), 0, 1)  # subject-normalised, geometric
        srt = np.sort(self.ds[m])
        self.eq = np.clip(0.7 * np.searchsorted(srt, self.ds) / len(srt) + 0.3 * self.ds, 0, 1)  # equalised, for looks
        self._dino = None

    @property
    def dino(self):
        if self._dino is None:
            p, q = self.d / "dino6.npy", self.d / "dino6raw.npy"
            if not (p.exists() and q.exists()):
                g, r = dino_components(self)
                np.save(p, g)
                np.save(q, r)
            self._dino = (np.load(p), np.load(q))
        return self._dino[0]

    @property
    def dino_raw(self):
        self.dino
        return self._dino[1]

    def dino_rgb(self, comps=(0, 1, 2), raw=False):
        c = (self.dino_raw if raw else self.dino)[..., list(comps)]
        m = self.mask > 0.5
        lo, hi = np.percentile(c[m], [2, 98], axis=0)
        return np.clip((c - lo) / (hi - lo), 0, 1)


_dino = None


def guided(I, p, r=8, eps=1e-3):
    """He et al. guided filter: edge-aware smoothing of p using guide I."""
    b = lambda x: cv2.blur(x, (2 * r + 1, 2 * r + 1))
    mI, mp = b(I), b(p)
    a = (b(I * p) - mI * mp) / (b(I * I) - mI * mI + eps)
    return b(a) * I + b(mp - a * mI)


def dino_components(s: S, res=1344, k=6):
    """DINOv2 patch features at high res, averaged over half-patch shifts, PCA -> k components, guided upsampling."""
    global _dino
    from transformers import AutoModel

    if _dino is None:
        _dino = AutoModel.from_pretrained("facebook/dinov2-base").to(dev).eval()
    base = cv2.resize(s.img, (res, res), interpolation=cv2.INTER_AREA)
    g = res // 14

    def feats(im):
        x = (im - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
        x = torch.tensor(x.transpose(2, 0, 1)[None], dtype=torch.float32, device=dev)
        with torch.no_grad():
            return _dino(pixel_values=x).last_hidden_state[0, 1:].cpu().numpy()

    f0 = feats(base)  # single pass: blocky, textured
    m = cv2.resize(s.mask, (g, g), interpolation=cv2.INTER_AREA).reshape(-1) > 0.5
    mu = f0[m].mean(0)
    _, _, Vt = np.linalg.svd(f0[m] - mu, full_matrices=False)
    P = Vt[:k].T
    acc = np.zeros((res, res, k), np.float32)
    shifts = [(0, 0), (0, 7), (7, 0), (7, 7)]
    for dy, dx in shifts:
        im = np.roll(base, (-dy, -dx), (0, 1))
        c = ((feats(im) - mu) @ P).reshape(g, g, k).astype(np.float32)
        up = np.dstack([cv2.resize(c[..., i], (res, res), interpolation=cv2.INTER_CUBIC) for i in range(k)])
        acc += np.roll(up, (dy, dx), (0, 1))
    acc /= len(shifts)
    acc = np.dstack([cv2.resize(acc[..., i], (N, N), interpolation=cv2.INTER_CUBIC) for i in range(k)])
    lum = s.lum.astype(np.float32)
    raw = ((f0 - mu) @ P).reshape(g, g, k).astype(np.float32)
    raw = np.dstack([cv2.resize(raw[..., i], (N, N), interpolation=cv2.INTER_CUBIC) for i in range(k)])
    return np.dstack([guided(lum, acc[..., i].astype(np.float32)) for i in range(k)]), raw


# ---------------- helpers ----------------
def bayer(n=8):
    b = np.array([[0]])
    while b.shape[0] < n:
        b = np.block([[4 * b, 4 * b + 2], [4 * b + 3, 4 * b + 1]])
    return (b + 0.5) / b.size


def dither(t, levels=2, cell=2, n=8):
    small = cv2.resize(t, (N // cell, N // cell), interpolation=cv2.INTER_AREA)
    B = np.tile(bayer(n), (small.shape[0] // n + 1, small.shape[1] // n + 1))[: small.shape[0], : small.shape[1]]
    q = np.floor(small * (levels - 1) + B) / (levels - 1)
    return cv2.resize(np.clip(q, 0, 1).astype(np.float32), (N, N), interpolation=cv2.INTER_NEAREST)


def contour(v, width=1.0):
    """Anti-aliased lines at integer values of v."""
    f = np.abs(v - np.round(v))
    gy, gx = np.gradient(v)
    w = np.abs(gx) + np.abs(gy) + 1e-4
    return np.clip(1 - f / (w * width), 0, 1)


def on_bg(rgb, mask, bg):
    m = mask[..., None]
    return rgb * m + np.array(bg, np.float32) / 255 * (1 - m)


def clayshade(s, light=(-0.7, -0.5, 0.55)):
    return shade(s.n, light)


rim = lambda s, p=2.0: np.clip(1 - s.n[..., 2], 0, 1) ** p
grey3 = lambda a: np.dstack([a] * 3)
yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)


def integrate_normals(n):
    """Frankot-Chellappa: least-squares height field whose gradients match the normal map (solved in Fourier space)."""
    nz = np.clip(n[..., 2], 0.25, 1)
    P, Q = np.fft.fft2(-n[..., 0] / nz), np.fft.fft2(-n[..., 1] / nz)
    wy, wx = np.meshgrid(np.fft.fftfreq(N) * 2 * np.pi, np.fft.fftfreq(N) * 2 * np.pi, indexing="ij")
    Z = (-1j * wx * P - 1j * wy * Q) / (wx**2 + wy**2 + 1e-9)
    Z[0, 0] = 0
    return np.real(np.fft.ifft2(Z))


def relief_depth(s, k=0.08):
    """Depth + fine detail from integrated Marigold normals, then local contrast (CLAHE)."""
    Z = integrate_normals(s.n)
    det = Z - gaussian_filter(Z, 10)
    det /= det[s.mask > 0.5].std() + 1e-8
    d = np.clip(s.eq + k * det, 0, 1)
    c = cv2.createCLAHE(clipLimit=2.5, tileGridSize=(8, 8)).apply((d * 65535).astype(np.uint16))
    return c.astype(np.float32) / 65535


# ---------------- HD favourites ----------------
def raw_scene_hd(s):
    return grey3(s.depth)


def raw_subject_hd(s):
    return grey3(s.eq * s.mask)


def raw_relief(s):
    return grey3(relief_depth(s) * s.mask)


def dino_texture(s):
    return s.dino_rgb(raw=True) * s.mask[..., None]


def normal_map(s):
    return (s.n * 0.5 + 0.5) * s.mask[..., None]


def clay_hd(s):
    return grey3((0.12 + 0.88 * clayshade(s)) * s.mask) * np.array([0.96, 0.92, 0.86])


def topo_hd(s, n=70):
    v = s.eq * n
    line = contour(v, 1.1) * np.where(np.round(v) % 5 == 0, 1.0, 0.6)
    return on_bg(ramp(s.eq, SUNSET) * line[..., None] * 1.15, s.mask, NAVY)


def terrain_hd(s, n=24):
    tint = ramp(np.floor(s.eq * n) / n, [(0, (40, 70, 60)), (0.3, (120, 150, 90)), (0.55, (220, 200, 140)),
                                          (0.8, (190, 120, 80)), (1, (250, 245, 240))])
    out = tint * (0.4 + 0.8 * clayshade(s))[..., None]
    out *= 1 - 0.55 * contour(s.eq * n, 0.9)[..., None]
    return on_bg(out, s.mask, (237, 230, 209))


def bayer_hd(s):
    ln = np.clip((s.lum - np.percentile(s.lum, 2)) / (np.ptp(s.lum) + 1e-6), 0, 1)
    t = (0.75 * s.eq + 0.25 * ln) * s.mask
    q = dither(t, levels=3, cell=2)
    return ramp(q, [(0, NAVY), (0.5, (235, 95, 60)), (1, CREAM)])


def sunset_hd(s):
    return on_bg(ramp(s.eq, SUNSET) * (0.7 + 0.4 * clayshade(s))[..., None], s.mask, NAVY)


def dino_hd(s):
    return s.dino_rgb() * s.mask[..., None]


def dino_blocks(s, g=48):
    """Components 3-5 instead of 0-2, sampled on a coarse grid: crunchy feature mosaic."""
    c = s.dino_rgb((3, 4, 5))
    c = cv2.resize(cv2.resize(c, (g, g), interpolation=cv2.INTER_AREA), (N, N), interpolation=cv2.INTER_NEAREST)
    m = cv2.resize(cv2.resize(s.mask, (g, g), interpolation=cv2.INTER_AREA), (N, N), interpolation=cv2.INTER_NEAREST)
    return c * (m > 0.5)[..., None]


def moire_hd(s, lam=4.5, K=11.0):
    d = gaussian_filter(s.eq * s.mask, 1.0)
    g1 = np.sin(2 * np.pi * yy / lam) > 0
    g2 = np.sin(2 * np.pi * (yy / lam + xx / lam * 0.015 + d * K)) > 0
    return ramp((g1 & g2).astype(np.float32), [(0, NAVY), (1, CREAM)])


# ---------------- clay + processing ----------------
def clay_studio(s):
    """Three coloured lights: warm key, magenta fill, cyan rim."""
    key = clayshade(s, (-0.8, -0.4, 0.45))[..., None] * np.array([1.0, 0.62, 0.32])
    fill = shade(s.n, (0.7, 0.1, 0.7))[..., None] * np.array([0.45, 0.12, 0.42])
    rm = rim(s, 2.5)[..., None] * np.array([0.2, 0.85, 1.0]) * 1.3
    return on_bg(key + fill + rm, s.mask, (8, 6, 16))


def clay_chrome(s):
    """Mirror material: reflect the view ray off the normal into a procedural sunset sky."""
    n = s.n
    r = 2 * n[..., 2:3] * n - np.array([0, 0, 1.0])
    t = -r[..., 1]  # up in image space is -y
    sky = ramp(np.clip(t, 0, 1), [(0, (255, 170, 90)), (0.15, (245, 90, 70)), (0.45, (120, 30, 100)), (1, (20, 10, 50))])
    ground = ramp(np.clip(-t, 0, 1), [(0, (150, 80, 70)), (0.4, (60, 35, 50)), (1, (25, 18, 30))])
    env = np.where((t > 0)[..., None], sky, ground)
    env += np.exp(-np.abs(t) * 60)[..., None] * np.array([1.0, 0.9, 0.7])  # bright horizon line
    L = np.array([-0.5, -0.7, 0.5]) / np.linalg.norm([-0.5, -0.7, 0.5])
    env += np.clip((r * L).sum(2), 0, 1)[..., None] ** 80 * 1.5
    return on_bg(env, s.mask, (10, 8, 20))


def clay_foil(s):
    """Holographic / thin-film iridescence: hue shifts with surface angle."""
    a = s.n[..., 0] * 0.6 + s.n[..., 1] * 0.4 + (1 - s.n[..., 2]) * 1.8 + s.eq * 0.5
    hsv = np.dstack([np.mod(a * 1.3, 1), np.full_like(a, 0.55), 0.35 + 0.75 * clayshade(s)])
    return on_bg(np.clip(hsv_to_rgb(np.clip(hsv, 0, 1)), 0, 1), s.mask, (12, 12, 18))


def clay_scan(s, lam=9.0, K=30.0):
    """Structured light: stripes from an off-axis projector bend over the face (how 3D scanners work)."""
    stripes = (np.sin(2 * np.pi * (xx / lam + s.ds * K)) > 0).astype(np.float32)
    lit = (0.25 + 0.75 * clayshade(s)) * stripes
    return on_bg(lit[..., None] * np.array([0.55, 0.85, 1.0]) + rim(s, 3)[..., None] * 0.15, s.mask, (4, 6, 12))


def clay_engraved(s, n=45):
    base = (0.2 + 0.8 * clayshade(s))[..., None] * np.array([0.97, 0.9, 0.78])
    ln = contour(s.eq * n, 1.0)[..., None]
    out = base * (1 - 0.75 * ln) + ln * np.array([0.85, 0.55, 0.15]) * 0.4
    return on_bg(out, s.mask, (20, 16, 14))


def clay_dino(s):
    return on_bg(s.dino_rgb() * (0.2 + 0.95 * clayshade(s))[..., None], s.mask, (8, 8, 12))


def clay_dither(s):
    t = (0.08 + 0.92 * clayshade(s)) * s.mask
    return ramp(dither(t, 2, 2), [(0, NAVY), (1, (255, 150, 90))])


def clay_xray(s):
    e = rim(s, 1.4) * 0.9 + clayshade(s) * 0.12
    return on_bg(e[..., None] * np.array([0.4, 1.0, 0.9]) * 1.2, s.mask, (2, 6, 10))


# ---------------- more weird: moire / fourier / dino mixes ----------------
def moire_radial(s, lam=5.0, K=8.0):
    """Concentric rings vs rings pushed outward by depth: circular moire, natural fit for a round avatar."""
    r = np.hypot(xx - N / 2, yy - N / 2)
    d = gaussian_filter(s.eq * s.mask, 1.0)
    g = (np.sin(2 * np.pi * r / lam) > 0) & (np.sin(2 * np.pi * (r / lam + d * K)) > 0)
    return ramp(g.astype(np.float32), [(0, (20, 8, 30)), (1, (255, 190, 120))])


def moire_rgb(s, lam=5.0):
    """Three gratings at 0/60/120 degrees, one per colour channel, each bent by depth by a different amount."""
    d = gaussian_filter(s.eq * s.mask, 1.0)
    out = []
    for th, K in ((0, 9), (np.pi / 3, 11), (2 * np.pi / 3, 13)):
        u = xx * np.cos(th) + yy * np.sin(th)
        p = (0.5 + 0.5 * np.sin(2 * np.pi * u / lam)) * (0.5 + 0.5 * np.sin(2 * np.pi * (u / lam + d * K)))
        out.append(0.55 * gaussian_filter(p, lam * 0.6) * 2.2 + 0.45 * p)
    return np.clip(np.dstack(out), 0, 1)


def _phase_only(ch):
    F = np.fft.fft2(ch - ch.mean())
    r = gaussian_filter(np.abs(np.real(np.fft.ifft2(np.exp(1j * np.angle(F))))), 1.3)
    return np.clip(r / np.percentile(r, 99.5), 0, 1) ** 0.55


def fourier_rgb(s):
    return np.dstack([_phase_only(s.lum), _phase_only(s.eq), _phase_only(s.n[..., 0])])  # R photo, G depth, B normals


def fourier_swap(s):
    """Amplitude spectrum of the photo + phase spectrum of the depth map."""
    A = np.abs(np.fft.fft2(s.lum - s.lum.mean()))
    P = np.angle(np.fft.fft2(s.eq - s.eq.mean()))
    r = np.real(np.fft.ifft2(A * np.exp(1j * P)))
    r = (r - np.percentile(r, 1)) / (np.percentile(r, 99.5) - np.percentile(r, 1))
    return ramp(np.clip(r, 0, 1), SUNSET)


def fourier_bandpass(s, f0=0.035, f1=0.07):
    """Keep only one ring of spatial frequencies: the face as interference ripples."""
    fy, fx = np.meshgrid(np.fft.fftfreq(N), np.fft.fftfreq(N), indexing="ij")
    f = np.hypot(fx, fy)
    band = np.exp(-((f - (f0 + f1) / 2) / ((f1 - f0) / 2)) ** 2)
    r = np.real(np.fft.ifft2(np.fft.fft2(s.lum - s.lum.mean()) * band))
    r = 0.5 + r / (np.percentile(np.abs(r), 99.5) * 2)
    return np.clip(r, 0, 1)[..., None] * ramp(s.eq * 0.8 + 0.2, SUNSET) * 1.2


def dino_moire(s, lam=5.0, K=10.0):
    d = gaussian_filter(s.eq * s.mask, 1.0)
    g = 0.5 + 0.5 * np.sin(2 * np.pi * (yy / lam + d * K))
    return s.dino_rgb() * (0.25 + 0.85 * g)[..., None] * s.mask[..., None]


def dino_topo(s, n=28):
    """Contour lines of the first DINO feature component: a topographic map of what the model 'sees'."""
    pc = gaussian_filter(s.dino_rgb((0, 1, 2))[..., 0], 2)
    ln = contour(pc * n, 1.2)
    return on_bg(s.dino_rgb() * (0.15 + 1.0 * ln)[..., None], s.mask, (6, 6, 10))


EFFECTS = [raw_scene_hd, raw_subject_hd, raw_relief, normal_map, clay_hd, topo_hd, terrain_hd, bayer_hd, sunset_hd,
           dino_hd, dino_texture, dino_blocks, moire_hd,
           clay_studio, clay_chrome, clay_foil, clay_scan, clay_engraved, clay_dino, clay_dither, clay_xray,
           moire_radial, moire_rgb, fourier_rgb, fourier_swap, fourier_bandpass, dino_moire, dino_topo]


def run(d: Path):
    s = S(d)
    od = OUT / "r2" / d.name
    od.mkdir(parents=True, exist_ok=True)
    tiles = [("photo", to8(s.img))]
    for fx in EFFECTS:
        rgb8 = to8(fx(s))
        Image.fromarray(rgb8).save(od / f"{fx.__name__}.png")
        tiles.append((fx.__name__, rgb8))
    sheet(tiles, cols=6, tile=340, path=OUT / "r2" / f"{d.name}_r2.png")
    print("sheet:", d.name, flush=True)


if __name__ == "__main__":
    for a in sys.argv[1:]:
        run(Path(a))
