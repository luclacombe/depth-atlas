"""Extract signals from photos: depth (Depth Anything V2), subject mask, face-centred square crop.

Usage: uv run extract.py <image> [<image> ...]
Writes signals/<stem>/{image.png, depth.npy, depth.png, mask.png}
All signals are cropped to a square around the face (avatar framing).
"""
import sys
from pathlib import Path

import cv2
import numpy as np
import torch
from PIL import Image, ImageOps
from pillow_heif import register_heif_opener
from transformers import pipeline

register_heif_opener()
ROOT = Path(__file__).parent
OUT = ROOT / "signals"
MAX_SIDE = 2048  # working resolution for the full photo
CROP = 1024  # final square size

device = "mps" if torch.backends.mps.is_available() else "cpu"
_depth = None


def depth_model():
    global _depth
    if _depth is None:
        # Large = best quality, CC-BY-NC: fine for personal exploration, NOT for the shipped app.
        _depth = pipeline("depth-estimation", model="depth-anything/Depth-Anything-V2-Large-hf", device=device)
    return _depth


def load(path: Path) -> Image.Image:
    im = ImageOps.exif_transpose(Image.open(path)).convert("RGB")
    im.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    return im


def face_box(rgb: np.ndarray):
    # YuNet (OpenCV model zoo) small CNN face detector
    h, w = rgb.shape[:2]
    det = cv2.FaceDetectorYN.create(str(ROOT / "models/yunet.onnx"), "", (w, h), 0.7)
    _, faces = det.detect(cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR))
    if faces is None or len(faces) == 0:
        return None
    return max(faces[:, :4].astype(int), key=lambda f: f[2] * f[3])  # biggest face


def square_crop(h, w, box, scale=2.4):
    if box is None:  # fallback: centre-top square
        s = min(h, w)
        return 0, (w - s) // 2, s
    x, y, fw, fh = box
    s = int(min(max(fw, fh) * scale, h, w))
    cx, cy = x + fw / 2, y + fh / 2 + fh * 0.15  # nudge down to include neck/shoulders
    x0 = int(np.clip(cx - s / 2, 0, w - s))
    y0 = int(np.clip(cy - s / 2, 0, h - s))
    return y0, x0, s


def subject_mask(im: Image.Image) -> np.ndarray:
    from rembg import new_session, remove

    global _sess
    try:
        _sess
    except NameError:
        _sess = new_session("birefnet-portrait")
    m = remove(im, session=_sess, only_mask=True)
    return np.asarray(m.convert("L"))


def run(path: Path):
    im = load(path)
    rgb = np.asarray(im)
    h, w = rgb.shape[:2]

    depth = np.asarray(depth_model()(im)["predicted_depth"].squeeze().cpu().float().numpy())
    depth = cv2.resize(depth, (w, h), interpolation=cv2.INTER_CUBIC)  # relative inverse depth: higher = closer
    mask = subject_mask(im)

    y0, x0, s = square_crop(h, w, face_box(rgb))
    sl = (slice(y0, y0 + s), slice(x0, x0 + s))
    crop = lambda a, interp: cv2.resize(a[sl], (CROP, CROP), interpolation=interp)
    rgb_c = crop(rgb, cv2.INTER_AREA)
    depth_c = crop(depth, cv2.INTER_CUBIC)
    mask_c = crop(mask, cv2.INTER_LINEAR)

    # normalise depth to 0..1 using robust percentiles over the crop
    lo, hi = np.percentile(depth_c, [1, 99.5])
    depth_n = np.clip((depth_c - lo) / (hi - lo + 1e-8), 0, 1).astype(np.float32)

    d = OUT / path.stem
    d.mkdir(parents=True, exist_ok=True)
    Image.fromarray(rgb_c).save(d / "image.png")
    np.save(d / "depth.npy", depth_n)
    Image.fromarray((depth_n * 65535).astype(np.uint16)).save(d / "depth16.png")
    Image.fromarray((depth_n * 255).astype(np.uint8)).save(d / "depth.png")
    Image.fromarray(mask_c).save(d / "mask.png")
    print(f"{path.name}: crop {s}px at ({x0},{y0}) -> {d}")


if __name__ == "__main__":
    for p in sys.argv[1:]:
        run(Path(p))
