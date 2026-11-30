"""README image: which depth-weight precision? (docs/img/depth-precision.webp)

Renders topo mono and moire sunset through the Python reference (explore/appref) from the browser's own depth
exports of the M0 spike, for the fishmonger portrait only (the one CC0 portrait allowed in README images, see
tools/portraits/SOURCES.md). The mask is the same everywhere (browser WASM fp32), so only the depth differs.

Inputs are the spike's git-ignored exports (spikes/browser-models/out/outdoor-fishmonger/: crop1024.rgb,
mask_wasm_fp32_512.u8, depth_<backend>_<dtype>_518.u16), made by running the spike page (spikes/browser-models/).

usage (from the repo root):
  uv run --project explore python tools/readme_precision.py [SPIKE_OUT_DIR]
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

REPO = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO / "explore"))
from appref import render as R  # noqa: E402
from appref.derive import derive  # noqa: E402

SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else REPO / "spikes/browser-models/out"
NAME = "outdoor-fishmonger"
DST = REPO / "docs/img/depth-precision.webp"

# (title, download and warm depth time from spikes/browser-models/REPORT.md, verdict, colour, file tag)
COLS = [
    ("WebGPU fp32", "94.5 MB, 0.16 s", "shipped", "#3fb950", "depth_webgpu_fp32_518"),
    ("WebGPU fp16", "47.4 MB, 0.11 s", "rejected", "#f85149", "depth_webgpu_fp16_518"),
    ("WASM fp16", "47.4 MB, 2.8 s", "shipped (fallback)", "#3fb950", "depth_wasm_fp16_518"),
    ("WASM q8", "26.0 MB, 2.7 s", "rejected", "#f85149", "depth_wasm_q8_518"),
]
Z = 300  # face crop, shown 1:1 (pixels of the 1024 render)
GAP = 8
LW = 110  # row label width
BG = (13, 17, 23)
FG = (230, 237, 243)
MUTED = (125, 133, 144)


def font(n):
    try:
        return ImageFont.load_default(size=n)
    except TypeError:
        return ImageFont.load_default()


d = SRC / NAME
img = np.fromfile(d / "crop1024.rgb", np.uint8).reshape(1024, 1024, 3)
mask = np.fromfile(d / "mask_wasm_fp32_512.u8", np.uint8).reshape(1024, 1024).astype(np.float32) / 255
ys, xs = np.nonzero(mask >= 0.5)
cy, cx = int(np.percentile(ys, 20)), int(np.median(xs))
y0, x0 = max(0, min(1024 - Z, cy - Z // 4)), max(0, min(1024 - Z, cx - Z // 2))

rows = {"topo mono": [], "moire sunset": []}  # plain "moire": the default bitmap font has no accented glyphs
for *_, tag in COLS:
    depth = np.fromfile(d / f"{tag}.u16", np.uint16).reshape(1024, 1024).astype(np.float32) / 65535
    fl = derive(img, depth, mask)
    for label, (effect, preset) in zip(rows, [("topo", "mono"), ("moire", "sunset")]):
        out = R.to8_round(R.render(effect, fl, preset))
        rows[label].append(Image.fromarray(out[y0:y0 + Z, x0:x0 + Z]))

HEAD = 70
W = LW + len(COLS) * (Z + GAP)
H = HEAD + len(rows) * (Z + GAP) + 4
sheet = Image.new("RGB", (W, H), BG)
dr = ImageDraw.Draw(sheet)
for i, (title, detail, verdict, colour, _) in enumerate(COLS):
    x = LW + i * (Z + GAP)
    dr.text((x, 8), title, fill=FG, font=font(22))
    dr.text((x, 38), detail, fill=MUTED, font=font(15))
    dr.text((x + Z - 4, 38), verdict, fill=colour, font=font(15), anchor="ra")
y = HEAD
for label, ims in rows.items():
    dr.multiline_text((10, y + 8), label.replace(" ", "\n"), fill=MUTED, font=font(16), spacing=4)
    for i, im in enumerate(ims):
        sheet.paste(im, (LW + i * (Z + GAP), y))
    y += Z + GAP

DST.parent.mkdir(parents=True, exist_ok=True)
sheet.save(DST, "WEBP", quality=90, method=6)
print(DST.relative_to(REPO), sheet.size, DST.stat().st_size, "bytes")
