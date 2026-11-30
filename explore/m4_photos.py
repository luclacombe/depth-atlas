"""M4 test photos: the CC0 fishmonger portrait + the public-domain / CC0 scenes in tools/scenes/.

Square crop like the app: side min(W, H); portraits top-centred (the app's default crop), scenes centred.
Resized to 1024 with Pillow LANCZOS (the app uses canvas 'high'; close enough for a model comparison).
"""
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

REPO = Path(__file__).resolve().parent.parent
SPIKE = REPO / "spikes/m4-models"
OUT = SPIKE / "out"
N = 1024

PHOTOS = {
    "fishmonger": (REPO / "tools/portraits/outdoor-fishmonger.jpg", "top"),
    "cat": (REPO / "tools/scenes/animal-cat.jpg", "centre"),
    "boots": (REPO / "tools/scenes/object-boots.jpg", "centre"),
    "lighthouse": (REPO / "tools/scenes/building-lighthouse.jpg", "centre"),
    "lake": (REPO / "tools/scenes/landscape-lake.jpg", "centre"),
    "sunflower": (REPO / "tools/scenes/plant-sunflower.jpg", "centre"),
}


def crop(name: str) -> np.ndarray:
    """1024 x 1024 x 3 uint8; cached as out/photos/<name>/image.png."""
    p = OUT / "photos" / name / "image.png"
    if p.exists():
        return np.asarray(Image.open(p).convert("RGB"))
    src, mode = PHOTOS[name]
    im = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
    w, h = im.size
    s = min(w, h)
    x0 = (w - s) // 2
    y0 = 0 if mode == "top" else (h - s) // 2
    im = im.crop((x0, y0, x0 + s, y0 + s)).resize((N, N), Image.LANCZOS)
    p.parent.mkdir(parents=True, exist_ok=True)
    im.save(p)
    return np.asarray(im)
