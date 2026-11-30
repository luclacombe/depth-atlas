"""Contact sheet per photo: uv run splats/sheet.py lab1 lab2  -> out/splats/<stem>_splats.png"""
import sys, pathlib
from PIL import Image, ImageDraw, ImageFont

OUT = pathlib.Path(__file__).resolve().parent.parent / "out" / "splats"
SIG = pathlib.Path(__file__).resolve().parent.parent / "signals"
CELLS = [("original", None), ("none  yaw 0", "none_0"), ("none  yaw 20", "none_20"), ("none  yaw 35", "none_35"),
         ("dissolve  yaw 0", "dissolve_0"), ("dissolve  yaw 20", "dissolve_20"),
         ("voxel  yaw 0", "voxel_0"), ("voxel  yaw 20", "voxel_20"),
         ("strokes  yaw 0", "strokes_0"), ("strokes  yaw 20", "strokes_20")]
COLS, T, LAB = 5, 400, 26

def font(sz):
    for p in ["/System/Library/Fonts/Menlo.ttc", "/System/Library/Fonts/Helvetica.ttc"]:
        try:
            return ImageFont.truetype(p, sz)
        except Exception:
            pass
    return ImageFont.load_default()

for stem in sys.argv[1:]:
    rows = (len(CELLS) + COLS - 1) // COLS
    sheet = Image.new("RGB", (COLS * T, rows * (T + LAB)), (13, 17, 23))
    d = ImageDraw.Draw(sheet)
    f = font(15)
    for i, (label, key) in enumerate(CELLS):
        x, y = (i % COLS) * T, (i // COLS) * (T + LAB)
        p = SIG / stem / "image.png" if key is None else OUT / stem / f"{key}.png"
        if p.exists():
            im = Image.open(p).convert("RGB").resize((T, T), Image.LANCZOS)
            sheet.paste(im, (x, y + LAB))
        d.text((x + 8, y + 5), label, fill=(201, 209, 217), font=f)
    path = OUT / f"{stem}_splats.png"
    sheet.save(path)
    print(path)
