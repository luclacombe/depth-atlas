"""Depth map + processing variants, rendered as a contact sheet.

Usage: uv run effects.py <signals/stem> [...]
Writes out/<stem>/<effect>.png and out/<stem>_sheet.png
"""
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).parent
OUT = ROOT / "out"
N = 1024


# ---------- signals ----------
def load(d: Path):
    img = np.asarray(Image.open(d / "image.png").convert("RGB")).astype(np.float32) / 255
    depth = np.load(d / "depth.npy")
    mask = np.asarray(Image.open(d / "mask.png")).astype(np.float32) / 255
    return img, depth, mask


def subject_depth(depth, mask):
    """Re-normalise depth inside the subject so the face uses the full 0..1 range."""
    inside = depth[mask > 0.5]
    lo, hi = np.percentile(inside, [2, 99.8])
    return np.clip((depth - lo) / (hi - lo + 1e-8), 0, 1)


def eq_depth(depth, mask, mix=0.7):
    """Histogram-equalise depth inside the subject: spreads the face over the full range (more visible detail).
    Not geometrically faithful, so shading uses subject_depth instead."""
    ds = subject_depth(depth, mask)
    inside = np.sort(ds[mask > 0.5])
    eq = np.searchsorted(inside, ds) / len(inside)
    return np.clip(mix * eq + (1 - mix) * ds, 0, 1)


def normals(depth, strength=300.0, sigma=3.0):
    d = gaussian_filter(depth, sigma)
    gy, gx = np.gradient(d)
    n = np.dstack([-gx * strength, -gy * strength, np.ones_like(d)])
    return n / np.linalg.norm(n, axis=2, keepdims=True)


def shade(n, light=(-0.5, -0.6, 0.65)):
    l = np.array(light) / np.linalg.norm(light)
    return np.clip((n * l).sum(2), 0, 1)


def fbm(seed=0, octaves=5, base=4):
    rng = np.random.default_rng(seed)
    out = np.zeros((N, N), np.float32)
    amp, tot = 1.0, 0.0
    for o in range(octaves):
        g = base * 2**o
        out += amp * cv2.resize(rng.random((g, g)).astype(np.float32), (N, N), interpolation=cv2.INTER_CUBIC)
        tot += amp
        amp *= 0.5
    return out / tot


def ramp(t, stops):
    """Map 0..1 to a colour gradient given [(pos, (r,g,b)), ...] with 0..255 colours."""
    pos = np.array([p for p, _ in stops])
    cols = np.array([c for _, c in stops], np.float32) / 255
    return np.dstack([np.interp(t, pos, cols[:, i]) for i in range(3)])


SUNSET = [(0, (20, 12, 40)), (0.35, (110, 30, 90)), (0.6, (230, 90, 60)), (0.85, (250, 180, 90)), (1, (255, 240, 210))]
to8 = lambda a: (np.clip(a, 0, 1) * 255).astype(np.uint8)
grey = lambda a: np.dstack([a] * 3)


# ---------- effects ----------
def raw_scene(img, depth, mask):
    return grey(depth)


def raw_subject(img, depth, mask):
    return grey(eq_depth(depth, mask) * mask)


def terraces(img, depth, mask, levels=9):
    ds = eq_depth(depth, mask)
    q = np.floor(ds * levels) / levels
    edge = cv2.Canny(to8(q), 1, 1) > 0
    out = q * 0.9 + 0.1 * shade(normals(ds))
    out[edge] = 1.0
    return grey(out * mask)


def topo_lines(img, depth, mask, n=40):
    ds = eq_depth(depth, mask)
    v = ds * n
    f = np.abs(v - np.round(v))
    w = np.abs(np.gradient(v)[0]) + np.abs(np.gradient(v)[1]) + 1e-4
    line = np.clip(1 - f / (w * 1.2), 0, 1)
    major = (np.round(v) % 5 == 0)
    line = line * np.where(major, 1.0, 0.55)
    return grey(line * mask) * np.array([1.0, 0.95, 0.85])


def terrain_map(img, depth, mask, n=14):
    """Hypsometric tints + hillshade + contour lines: a topographic map of the face."""
    ds = subject_depth(depth, mask)
    tint = ramp(np.floor(ds * n) / n, [(0, (40, 70, 60)), (0.3, (120, 150, 90)), (0.55, (220, 200, 140)),
                                         (0.8, (190, 120, 80)), (1, (250, 245, 240))])
    hs = shade(normals(ds, 500))[..., None]
    out = tint * (0.45 + 0.75 * hs)
    v = ds * n
    f = np.abs(v - np.round(v))
    w = np.abs(np.gradient(v)[0]) + np.abs(np.gradient(v)[1]) + 1e-4
    out *= 1 - 0.6 * np.clip(1 - f / (w * 0.9), 0, 1)[..., None]
    bg = np.array([0.93, 0.9, 0.82])
    return out * mask[..., None] + bg * (1 - mask[..., None])


def bayer_dither(img, depth, mask, cell=4):
    ds = eq_depth(depth, mask) * mask
    b = np.array([[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]]) / 16
    small = cv2.resize(ds, (N // cell, N // cell), interpolation=cv2.INTER_AREA)
    t = np.tile(b, (small.shape[0] // 4 + 1, small.shape[1] // 4 + 1))[: small.shape[0], : small.shape[1]]
    bit = (small > t).astype(np.float32)
    bit = cv2.resize(bit, (N, N), interpolation=cv2.INTER_NEAREST)
    return ramp(bit, [(0, (15, 15, 35)), (1, (255, 120, 70))])


def clay(img, depth, mask):
    ds = subject_depth(depth, mask)
    hs = shade(normals(ds, 600, 2), (-0.7, -0.4, 0.6))
    return grey((0.15 + 0.85 * hs) * mask) * np.array([0.95, 0.9, 0.85])


def ridgelines(img, depth, mask, rows=34, amp=0.16):
    ds = eq_depth(depth, mask) * mask
    ds = gaussian_filter(ds, 2)
    canvas = np.zeros((N, N, 3), np.uint8)
    xs = np.arange(0, N, 2)
    for i, y in enumerate(np.linspace(N * 0.08, N * 1.02, rows)):
        yy = int(min(y, N - 1))
        ys = y - ds[yy, xs] * amp * N * 2.2
        pts = np.stack([xs, ys], 1).astype(np.int32)
        poly = np.vstack([pts, [[N, N], [0, N]]])
        cv2.fillPoly(canvas, [poly], (12, 10, 24))  # occlude lines behind
        c = ramp(np.array([i / rows]), SUNSET)[0, 0]
        cv2.polylines(canvas, [pts], False, tuple(int(v * 255) for v in c), 4, cv2.LINE_AA)
    return canvas.astype(np.float32) / 255


def noise_warp_topo(img, depth, mask, n=28):
    """Contours of depth sampled through a noise-warped space: organic, marbled topography."""
    ds = subject_depth(depth, mask)
    yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)
    k = 40
    wx = xx + (fbm(1) - 0.5) * k * 2
    wy = yy + (fbm(2) - 0.5) * k * 2
    dw = cv2.remap(ds.astype(np.float32), wx, wy, cv2.INTER_LINEAR)
    v = dw * n + fbm(3, base=3) * 3
    band = (np.floor(v) % 2)
    col = ramp(np.clip(dw, 0, 1), SUNSET)
    out = col * (0.55 + 0.45 * band[..., None])
    m = cv2.remap(mask.astype(np.float32), wx, wy, cv2.INTER_LINEAR)[..., None]
    return out * m + np.array([0.05, 0.03, 0.09]) * (1 - m)


def halftone(img, depth, mask, cell=14):
    ds = eq_depth(depth, mask) * mask
    canvas = np.full((N, N, 3), (16, 14, 30), np.uint8)
    for y in range(cell // 2, N, cell):
        for x in range(cell // 2, N, cell):
            r = ds[y, x] * cell * 0.62
            if r > 0.6:
                cv2.circle(canvas, (x, y), int(round(r)), (250, 200, 150), -1, cv2.LINE_AA)
    return canvas.astype(np.float32) / 255


def sunset_ramp(img, depth, mask):
    ds = eq_depth(depth, mask)
    return ramp(ds * mask, SUNSET)


EFFECTS = [raw_scene, raw_subject, terraces, topo_lines, terrain_map,
           clay, bayer_dither, halftone, ridgelines, noise_warp_topo, sunset_ramp]


# ---------- contact sheet ----------
def circle_thumb(rgb8, size):
    t = cv2.resize(rgb8, (size, size), interpolation=cv2.INTER_AREA)
    m = np.zeros((size, size), np.uint8)
    cv2.circle(m, (size // 2, size // 2), size // 2, 255, -1, cv2.LINE_AA)
    return t, m


def sheet(tiles, cols=4, tile=420, path=None, bg=(32, 32, 32)):
    rows = (len(tiles) + cols - 1) // cols
    pad, lab = 16, 30
    S = np.full((rows * (tile + lab + pad) + pad, cols * (tile + pad) + pad, 3), bg, np.uint8)
    for i, (name, rgb8) in enumerate(tiles):
        r, c = divmod(i, cols)
        y, x = pad + r * (tile + lab + pad), pad + c * (tile + pad)
        S[y : y + tile, x : x + tile] = cv2.resize(rgb8, (tile, tile), interpolation=cv2.INTER_AREA)
        for sz, off in ((40, 8), (96, 56)):  # avatar-size previews, bottom-right
            t, m = circle_thumb(rgb8, sz)
            yy, xx = y + tile - sz - 8, x + tile - sz - off - (48 if sz == 40 else 0) - 8
            if sz == 96:
                xx = x + tile - sz - 8
            else:
                xx = x + tile - 96 - 8 - sz - 8
                yy = y + tile - sz - 8
            reg = S[yy : yy + sz, xx : xx + sz]
            a = (m / 255)[..., None]
            S[yy : yy + sz, xx : xx + sz] = (t * a + reg * (1 - a)).astype(np.uint8)
        cv2.putText(S, f"{i+1}. {name}", (x, y + tile + 22), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (230, 230, 230), 1, cv2.LINE_AA)
    Image.fromarray(S).save(path)


def run(sig: Path):
    img, depth, mask = load(sig)
    od = OUT / sig.name
    od.mkdir(parents=True, exist_ok=True)
    tiles = [("photo", to8(img))]
    for fx in EFFECTS:
        rgb8 = to8(fx(img, depth, mask))
        Image.fromarray(rgb8).save(od / f"{fx.__name__}.png")
        tiles.append((fx.__name__, rgb8))
    sheet(tiles, path=OUT / f"{sig.name}_sheet.png")
    print("sheet:", OUT / f"{sig.name}_sheet.png")


if __name__ == "__main__":
    for s in sys.argv[1:]:
        run(Path(s))
