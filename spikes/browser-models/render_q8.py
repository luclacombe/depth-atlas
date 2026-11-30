"""Render the browser's own depth exports through explore/appref (moire sunset, topo mono) to judge q8 visually.

Per portrait: rows = moire sunset full | moire face zoom | topo mono full; columns = depth from
browser WASM fp32, WASM q8, WebGPU fp16, WASM fp16 (if exported); mask always browser WASM fp32.
Writes out/<image>/q8_render.png and prints depth r inside the mask (>= 0.5) vs WASM fp32.

usage: uv run --project ../../explore python render_q8.py
"""
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "explore"))
from appref import render as R  # noqa: E402
from appref.derive import derive  # noqa: E402

VARIANTS = [("WASM fp32", "depth_wasm_fp32_518"), ("WASM q8", "depth_wasm_q8_518"),
            ("WebGPU fp16", "depth_webgpu_fp16_518"), ("WASM fp16", "depth_wasm_fp16_518")]


def main():
    for d in sorted(p for p in (HERE / "out").iterdir() if (p / "crop1024.rgb").exists()):
        img = np.fromfile(d / "crop1024.rgb", np.uint8).reshape(1024, 1024, 3)
        mask = np.fromfile(d / "mask_wasm_fp32_512.u8", np.uint8).reshape(1024, 1024).astype(np.float32) / 255
        fg = mask >= 0.5
        cols, heads = [], []
        ref = None
        for name, tag in VARIANTS:
            f = d / f"{tag}.u16"
            if not f.exists():
                continue
            depth = np.fromfile(f, np.uint16).reshape(1024, 1024).astype(np.float32) / 65535
            if ref is None:
                ref = depth
            r_fg = np.corrcoef(depth[fg], ref[fg])[0, 1]
            print(f"{d.name:22} {name:12} r inside mask vs WASM fp32: {r_fg:.5f}")
            fl = derive(img, depth, mask)
            m = R.to8_round(R.render("moire", fl, "sunset"))
            t = R.to8_round(R.render("topo", fl, "mono"))
            ys, xs = np.nonzero(fg)
            cy, cx = int(np.percentile(ys, 20)), int(np.median(xs))  # upper part of the subject = face
            y0, x0 = max(0, min(1024 - 384, cy - 96)), max(0, min(1024 - 384, cx - 192))
            zoom = np.asarray(Image.fromarray(m[y0:y0 + 384, x0:x0 + 384]).resize((512, 512), Image.Resampling.NEAREST))
            col = [np.asarray(Image.fromarray(m).resize((512, 512), Image.Resampling.LANCZOS)), zoom,
                   np.asarray(Image.fromarray(t).resize((512, 512), Image.Resampling.LANCZOS))]
            cols.append(np.concatenate(col, 0))
            heads.append(f"{name}  r_fg {r_fg:.4f}")
        sheet = Image.fromarray(np.concatenate(cols, 1))
        canvas = Image.new("RGB", (sheet.width, sheet.height + 28), "white")
        canvas.paste(sheet, (0, 28))
        dr = ImageDraw.Draw(canvas)
        for i, h in enumerate(heads):
            dr.text((i * 512 + 8, 8), h, fill="black")
        canvas.save(d / "q8_render.png")


if __name__ == "__main__" and "--wobble" not in sys.argv:
    main()


def wobble():
    """Local (high-pass) depth error vs WASM fp32 inside the mask: rms of (v - ref) - blur(v - ref, 4),
    in normalised-depth units and relative to the subject's own local depth variation."""
    from scipy.ndimage import gaussian_filter
    for d in sorted(p for p in (HERE / "out").iterdir() if (p / "crop1024.rgb").exists()):
        fg = np.fromfile(d / "mask_wasm_fp32_512.u8", np.uint8).reshape(1024, 1024) >= 128
        load = lambda t: np.fromfile(d / f"{t}.u16", np.uint16).reshape(1024, 1024).astype(np.float64) / 65535
        ref = load("depth_wasm_fp32_518")
        own = np.sqrt(np.mean((ref - gaussian_filter(ref, 4))[fg] ** 2))
        out = []
        for name, tag in VARIANTS[1:]:
            if (d / f"{tag}.u16").exists():
                e = load(tag) - ref
                hp = np.sqrt(np.mean((e - gaussian_filter(e, 4))[fg] ** 2))
                out.append(f"{name} {hp:.2e} ({hp / own:.1%})")
        print(f"{d.name:22} local error rms vs fp32 (share of fp32's own local variation): " + ", ".join(out))


if __name__ == "__main__" and "--wobble" in sys.argv:
    wobble()
