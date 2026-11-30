"""Contact sheet of Blender renders of every fal model: rows = stem/model, cols = look x yaw.
Usage: uv run fal_sheet.py  -> out/fal/sheet_<stem>.png"""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).parent / "out" / "fal"
COLS = [("y+0", "tex"), ("y+0", "clay"), ("y+30", "clay"), ("y-30", "clay"), ("y-30", "matcap"), ("y+30", "tex")]
T = 300
for sd in sorted(p for p in OUT.iterdir() if p.is_dir() and p.name.startswith("IMG")):
    rows = [m for m in sorted(sd.iterdir()) if (m / "head").is_dir()]
    W = Image.new("RGB", (T * (len(COLS) + 1), T * len(rows)), (13, 17, 23))
    dr = ImageDraw.Draw(W)
    for i, m in enumerate(rows):
        src = Image.open(sd.parents[2] / "signals" / sd.name / "image.png").convert("RGB").resize((T, T))
        W.paste(src, (0, i * T))
        dr.text((6, i * T + 6), m.name, fill=(255, 255, 255))
        for j, (y, look) in enumerate(COLS):
            f = m / "head" / f"{y}_{look}.png"
            if f.exists():
                im = Image.open(f).convert("RGBA").resize((T, T))
                bg = Image.new("RGBA", (T, T), (13, 17, 23, 255))
                bg.alpha_composite(im)
                W.paste(bg.convert("RGB"), ((j + 1) * T, i * T))
                dr.text(((j + 1) * T + 6, i * T + 6), f"{y} {look}", fill=(125, 133, 144))
    W.save(OUT / f"sheet_{sd.name}.png")
    print("sheet", sd.name)
