"""M0: does the browser recipe keep the look? Lab recipe vs app recipe, side by side.

Columns:
  (a) lab: DA-V2 Large two-scale + BiRefNet + Marigold detail/normals, rendered with the lab code
  (b) app: DA-V2 Small two-scale 518+1036 fp32 + MODNet fp32 + depth-derived detail/normals
  (c) app: DA-V2 Small 518 fp32 + MODNet fp32
  (d) app: DA-V2 Small 518 q8 + MODNet q8 (the WASM fallback weights)

Usage:
  uv run m0_small.py                 # lab photos (explore/signals/{lab1,lab2,lab3}) -> out/m0/
  uv run m0_small.py --public DIR    # public-domain portraits in DIR, columns b-d only -> out/m0/public/
Outputs stay local (personal photos): never commit or upload out/.
"""
from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import gaussian_filter

from appref import render as R
from appref import signals_onnx as so
from appref.derive import Fields, derive, shade

ROOT = Path(__file__).parent
OUT = ROOT / "out" / "m0"
LAB_ROWS = ["lab1", "lab2", "lab3"]
CANVAS = (13, 17, 23)
INK = (230, 237, 243)
MUTED = (125, 133, 144)

COLS = {
    "a": "(a) lab: Large 2-scale + BiRefNet + Marigold",
    "b": "(b) app: Small 518+1036 fp32 + MODNet",
    "c": "(c) app: Small 518 fp32 + MODNet",
    "d": "(d) app: Small 518 q8 + MODNet q8",
}
LOOKS = [("moire", "sunset"), ("bands", "muted"), ("topo", "mono")]


def font(size):
    return ImageFont.load_default(size=size)


# ---------------- signals per column ----------------
def lab_column(stem):
    from round2 import S, integrate_normals
    from round3 import relief_detail

    s = S(ROOT / "signals" / stem)
    detail = np.clip(gaussian_filter(relief_detail(s), 1.5), -2.5, 2.5)
    Z = integrate_normals(s.n)
    bgm = s.mask < 0.5
    det_bg = gaussian_filter(Z - gaussian_filter(Z, 8), 1.2)
    det_bg /= det_bg[bgm].std() + 1e-8
    f = derive(s.img, s.depth, s.mask, detail=detail, normal=s.n, det_bg=det_bg, eps=1e-8)
    return s, f


def lab_render(s, look):
    import bands_muted
    import moire4
    import topo_variants

    topo_variants._bg_cache.clear()  # lab cache is keyed by id(s), which CPython reuses: stale across photos
    return {"moire": moire4.sunset, "bands": bands_muted.V["a_canvas_brick_lines"],
            "topo": topo_variants.gh_mono}[look[0]](s)


def app_columns(img):
    cfg = {"b": dict(two_scale=True), "c": dict(), "d": dict(depth_dtype="q8", mask_dtype="q8")}
    so.compute(img[:64, :64].repeat(16, 0).repeat(16, 1), two_scale=True)  # warm-up (518 + 1036 shapes): not counted
    so.compute(img[:64, :64].repeat(16, 0).repeat(16, 1), depth_dtype="q8", mask_dtype="q8")
    out = {}
    for k, kw in cfg.items():
        raw = so.compute(img, **kw)
        t = time.perf_counter()
        f = derive(raw.image, raw.depth, raw.mask)
        raw.meta["derive_ms"] = round((time.perf_counter() - t) * 1000)
        out[k] = (raw, f)
    return out


# ---------------- tiles ----------------
def to_img(a):
    return Image.fromarray(R.to8_round(a))


def circle(rgb8: Image.Image, size, bg=CANVAS, ss=4):
    """Avatar at `size` px: high-quality downscale, anti-aliased circular crop on the page colour."""
    small = rgb8.resize((size, size), Image.LANCZOS)
    m = Image.new("L", (size * ss, size * ss), 0)
    ImageDraw.Draw(m).ellipse((0, 0, size * ss - 1, size * ss - 1), fill=255)
    m = m.resize((size, size), Image.LANCZOS)
    out = Image.new("RGB", (size, size), bg)
    out.paste(small, (0, 0), m)
    return out


def cell(rgb8: Image.Image, tile):
    """Main tile + a 96 px and a 40 px circle (actual pixel size) underneath, on #0d1117."""
    h = tile + 8 + 96 + 8
    c = Image.new("RGB", (tile, h), CANVAS)
    c.paste(rgb8.resize((tile, tile), Image.LANCZOS), (0, 0))
    c.paste(circle(rgb8, 96), (8, tile + 8))
    c.paste(circle(rgb8, 40), (8 + 96 + 16, tile + 8 + 28))
    return c


def grid(rows, header, row_labels, path, title, tile, cell_h):
    """rows: list of lists of PIL images (None = empty)."""
    ncol = max(len(r) for r in rows)
    pad, top, left = 10, 70, 150
    W = left + ncol * (tile + pad) + pad
    H = top + len(rows) * (cell_h + pad) + pad
    sheet = Image.new("RGB", (W, H), CANVAS)
    d = ImageDraw.Draw(sheet)
    d.text((pad, 10), title, fill=INK, font=font(22))
    for j, h in enumerate(header):
        d.text((left + j * (tile + pad), 44), h, fill=INK, font=font(13))
    for i, (r, lab) in enumerate(zip(rows, row_labels)):
        y = top + i * (cell_h + pad)
        d.multiline_text((pad, y + 4), lab, fill=MUTED, font=font(14))
        for j, im in enumerate(r):
            if im is not None:
                sheet.paste(im, (left + j * (tile + pad), y))
    path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(path, optimize=True)
    return path


def zoom_box(f: Fields, size=384):
    """Square around the upper-middle of the subject (face), clamped to the frame."""
    m = (f.mask if f.mask is not None else f.m08) > 0.5
    n = m.shape[0]
    if m.sum() < 100:
        cy, cx = n // 2, n // 2
    else:
        ys, xs = np.nonzero(m)
        cy, cx = int(np.percentile(ys, 30)), int(np.median(xs))
    y0, x0 = np.clip(cy - size // 2, 0, n - size), np.clip(cx - size // 2, 0, n - size)
    return y0, x0, size


# ---------------- numbers ----------------
def pearson(a, b, sel):
    return float(np.corrcoef(a[sel].ravel(), b[sel].ravel())[0, 1])


def iou(a, b):
    a, b = a > 0.5, b > 0.5
    return float((a & b).sum() / max((a | b).sum(), 1))


def phase(f: Fields, p=R.MOIRE_DEFAULTS):
    return R.moire_phase(f, p)


def stats(cols, f_ref=None, mask_ref=None):
    """Per column: depth r vs (a) inside the BiRefNet mask, mask IoU vs BiRefNet, times; plus phase differences
    in moire cycles (what moves the pattern) to judge the 1036 pass and q8."""
    rows = {}
    for k, (raw, f) in cols.items():
        r = dict(meta=raw.meta)
        if f_ref is not None:
            sel = mask_ref > 0.5
            r["depth_r_vs_a"] = pearson(raw.depth, f_ref.depth, sel)
            r["eq_r_vs_a"] = pearson(f.eq, f_ref.eq, sel)
            r["detail_r_vs_a"] = pearson(f.detail, f_ref.detail, sel)
            r["mask_iou_vs_birefnet"] = iou(raw.mask, mask_ref)
        rows[k] = r
    fb, fc, fd = cols["b"][1], cols["c"][1], cols["d"][1]
    hp_ = lambda a: a - gaussian_filter(a, 4)
    # face/body interior (away from the silhouette, where any change of edge sharpness dominates percentiles)
    inner = (gaussian_filter(cols["c"][0].mask, 6) > 0.99) & (gaussian_filter(cols["d"][0].mask, 6) > 0.99)
    if inner.sum() < 1000:
        inner = sel
    sel = cols["c"][0].mask > 0.5
    kd, Ks = R.MOIRE_DEFAULTS["kd"], R.MOIRE_DEFAULTS["Ks"]
    rows["b_vs_c"] = dict(
        detail_r=pearson(fb.detail, fc.detail, sel),
        kd_detail_cycles_mean=float(np.abs(kd * (fb.detail - fc.detail))[sel].mean()),
        kd_detail_cycles_p99=float(np.percentile(np.abs(kd * (fb.detail - fc.detail))[sel], 99)),
        phase_cycles_mean=float(np.abs(phase(fb) - phase(fc))[sel].mean()),
        phase_hf_in_p50=float(np.percentile(np.abs(hp_(phase(fb)) - hp_(phase(fc)))[inner], 50)),
        phase_hf_in_p95=float(np.percentile(np.abs(hp_(phase(fb)) - hp_(phase(fc)))[inner], 95)),
        moire_px_changed=None,
    )
    hp = lambda a: a - gaussian_filter(a, 4)  # local (high-frequency) part: what makes lines wobble
    rows["c_vs_d"] = dict(
        depth_r=pearson(cols["c"][0].depth, cols["d"][0].depth, sel),
        mask_iou=iou(cols["c"][0].mask, cols["d"][0].mask),
        phase_cycles_mean=float(np.abs(phase(fc) - phase(fd))[sel].mean()),
        phase_hf_in_p50=float(np.percentile(np.abs(hp(phase(fc)) - hp(phase(fd)))[inner], 50)),
        phase_hf_in_p95=float(np.percentile(np.abs(hp(phase(fc)) - hp(phase(fd)))[inner], 95)),
        topo_hf_levels_p95=float(np.percentile(np.abs(hp(fc.eq * 60) - hp(fd.eq * 60))[inner], 95)),
    )
    return rows


# ---------------- per photo ----------------
def run_photo(name, img, lab_stem=None):
    img = np.asarray(img)
    cols = app_columns(img)
    renders = {}
    s = f_a = None
    if lab_stem:
        s, f_a = lab_column(lab_stem)
        renders["a"] = {look: lab_render(s, look) for look in LOOKS}
    for k, (raw, f) in cols.items():
        renders[k] = {look: R.render(look[0], f, look[1]) for look in LOOKS}
    num = stats(cols, f_a, s.mask if s is not None else None)
    # how much of the moire actually changes between b and c (pixels differing by > 8/255)
    mb, mc = renders["b"][LOOKS[0]], renders["c"][LOOKS[0]]
    num["b_vs_c"]["moire_px_changed"] = float((np.abs(mb - mc).max(2) > 8 / 255)[cols["c"][0].mask > 0.5].mean())
    fields = {k: v[1] for k, v in cols.items()}
    raws = {k: v[0] for k, v in cols.items()}
    if f_a is not None:
        fields["a"] = f_a
        raws["a"] = so.Raw(img, s.depth, s.mask, {})
    return renders, fields, raws, num


def diag_sheet(name, img, fields, raws, path):
    tile = 256
    keys = [k for k in "abcd" if k in fields]
    rows = []
    for k in keys:
        f, raw = fields[k], raws[k]
        g = lambda a: Image.fromarray(R.to8_round(np.dstack([a] * 3))).resize((tile, tile), Image.LANCZOS)
        rows.append([g(raw.depth), g(raw.mask), g(f.eq * (raw.mask > 0.5)), g(np.clip(f.detail / 5 + 0.5, 0, 1)),
                     g(shade(f.normal) * f.m08)])
    head = ["depth (normalised)", "mask", "eq (inside mask)", "detail (-2.5..2.5)", "shade(normal) x mask"]
    return grid(rows, head, [COLS[k].replace(": ", ":\n").replace(" + ", "\n+ ") for k in keys], path,
                f"M0 diagnostics: {name}", tile, tile)


def look_sheet(look, photos, path, public=False):
    tile = 300
    keys = "bcd" if public else "abcd"
    rows, labels = [], []
    for name, img, renders in photos:
        r = [cell(Image.fromarray(img).resize((tile, tile), Image.LANCZOS), tile)]
        r += [cell(to_img(renders[k][look]), tile) for k in keys]
        rows.append(r)
        labels.append(name)
    head = ["photo crop"] + [COLS[k] for k in keys]
    return grid(rows, head, labels, path, f"M0: {look[0]} {look[1]}  (circles: 96 px and 40 px, actual size)",
                tile, tile + 8 + 96 + 8)


def zoom_sheet(look, photos, fields_by_photo, path, public=False):
    keys = "bcd" if public else "abcd"
    rows, labels = [], []
    for name, img, renders in photos:
        y0, x0, sz = zoom_box(fields_by_photo[name]["c"])
        rows.append([Image.fromarray(R.to8_round(renders[k][look][y0:y0 + sz, x0:x0 + sz])) for k in keys])
        labels.append(name)
    return grid(rows, [COLS[k] for k in keys], labels, path, f"M0 zoom 1:1 (384 px of the 1024 render): {look[0]} {look[1]}",
                384, 384)


def write_numbers(nums, path, public=False):
    lines = ["# M0 numbers", "", ("" if public else "Depth r = Pearson of normalised depth inside the BiRefNet mask (> 0.5) "
             "vs column (a). IoU = mask > 0.5 vs BiRefNet. ") + "Times: onnxruntime CPU on this Mac, after warm-up (ms).", ""]
    if not public:
        lines += ["| photo | col | depth r vs a | eq r vs a | detail r vs a | mask IoU vs BiRefNet | depth ms | mask ms | derive ms |",
                  "|---|---|---|---|---|---|---|---|---|"]
    else:
        lines += ["| photo | col | depth ms | mask ms | derive ms |", "|---|---|---|---|---|"]
    for name, num in nums.items():
        for k in "bcd":
            r, m = num[k], num[k]["meta"]
            if public:
                lines.append(f"| {name} | {k} | {m['depth_ms']} | {m['mask_ms']} | {m['derive_ms']} |")
            else:
                lines.append(f"| {name} | {k} | {r['depth_r_vs_a']:.4f} | {r['eq_r_vs_a']:.4f} | {r['detail_r_vs_a']:.3f} | "
                             f"{r['mask_iou_vs_birefnet']:.4f} | {m['depth_ms']} | {m['mask_ms']} | {m['derive_ms']} |")
    lines += ["", "Two-scale (b) vs 518-only (c), and q8 (d) vs fp32 (c), inside the MODNet mask. Phase in moire cycles "
              "(1 cycle = one full fringe shift); hf = after removing a sigma-4 blur, i.e. the local wobble (the plain phase mean "
              "includes a global Kb*depth offset that only slides fringes); hf stats over the interior (blur(mask, 6) > 0.99 in both "
              "c and d), so silhouette sharpness does not dominate.", "",
              "| photo | b-c detail r | b-c kd*detail mean / p99 (cycles) | b-c phase mean | b-c phase hf p50 / p95 | b-c moire px changed | "
              "c-d depth r | c-d mask IoU | c-d phase mean | c-d phase hf p50 / p95 | c-d topo hf p95 (levels) |",
              "|---|---|---|---|---|---|---|---|---|---|---|"]
    for name, num in nums.items():
        bc, cd = num["b_vs_c"], num["c_vs_d"]
        lines.append(f"| {name} | {bc['detail_r']:.3f} | {bc['kd_detail_cycles_mean']:.3f} / {bc['kd_detail_cycles_p99']:.3f} | "
                     f"{bc['phase_cycles_mean']:.3f} | {bc['phase_hf_in_p50']:.3f} / {bc['phase_hf_in_p95']:.3f} | {bc['moire_px_changed']:.1%} | {cd['depth_r']:.4f} | {cd['mask_iou']:.4f} | "
                     f"{cd['phase_cycles_mean']:.3f} | {cd['phase_hf_in_p50']:.3f} / {cd['phase_hf_in_p95']:.3f} | {cd['topo_hf_levels_p95']:.3f} |")
    path.write_text("\n".join(lines) + "\n")
    (path.with_suffix(".json")).write_text(json.dumps(nums, indent=1))


VARIANTS = {  # (label, compute kwargs): what the browser's other weight files and a q8 smoothing fix would give
    "fp32": ("Small 518 fp32 + MODNet fp32 (= c)", dict()),
    "fp16": ("Small 518 fp16 + MODNet fp16 (WebGPU weights)", dict(depth_dtype="fp16", mask_dtype="fp16")),
    "q8": ("Small 518 q8 + MODNet fp32", dict(depth_dtype="q8")),
    "q8s2": ("q8, depth blur 2 px + MODNet fp32", dict(depth_dtype="q8", smooth=2.0)),
    "q8s4": ("q8, depth blur 4 px + MODNet fp32", dict(depth_dtype="q8", smooth=4.0)),
    "fp32s4": ("fp32, depth blur 4 px (cost of the blur)", dict(smooth=4.0)),
}


def variants(items, out):
    """Weight-file variants for the WASM / WebGPU paths, moire sunset + topo mono, full tile + zoom."""
    for look in (LOOKS[0], LOOKS[2]):
        rows, zrows, labels = [], [], []
        for name, img, _ in items:
            fs = {k: derive(*(lambda r: (r.image, r.depth, r.mask))(so.compute(img, **kw))) for k, (_, kw) in VARIANTS.items()}
            rs = {k: R.render(look[0], f, look[1]) for k, f in fs.items()}
            rows.append([cell(to_img(rs[k]), 300) for k in VARIANTS])
            y0, x0, sz = zoom_box(fs["fp32"])
            zrows.append([to_img(rs[k][y0:y0 + sz, x0:x0 + sz]).resize((300, 300), Image.LANCZOS) for k in VARIANTS])
            labels.append(name)
        head = [v[0] for v in VARIANTS.values()]
        print("sheet:", grid(rows, head, labels, out / f"variants_{look[0]}.png", f"M0 weight variants: {look[0]} {look[1]}",
                             300, 300 + 8 + 96 + 8), flush=True)
        print("sheet:", grid(zrows, head, labels, out / f"variants_zoom_{look[0]}.png",
                             f"M0 weight variants, zoom (384 px of 1024 shown at 300): {look[0]} {look[1]}", 300, 300), flush=True)


def detail_variants(items, out):
    """Is the detail term visible at kd 0.12, and does the depth-derived version stand in for Marigold?
    Same app signals (c: Small 518 fp32 + MODNet) with different detail fields."""
    from appref.derive import detail_masked

    heads = ["kd 0 (no detail)", "spec: depth - blur(depth,10), std over mask", "experiment: subject-only high-pass",
             "Marigold detail injected (lab, upper bound)", "experiment, kd 0.3"]
    rows, zrows, labels = [], [], []
    for name, img, stem in items:
        raw = so.compute(img)
        f = derive(raw.image, raw.depth, raw.mask)
        alt = derive(raw.image, raw.depth, raw.mask, detail=detail_masked(raw.depth, raw.mask))
        vs = [R.render("moire", f, "sunset", dict(kd=0.0)), R.render("moire", f, "sunset"),
              R.render("moire", alt, "sunset")]
        if stem:
            _, fa = lab_column(stem)
            vs.append(R.render("moire", derive(raw.image, raw.depth, raw.mask, detail=fa.detail), "sunset"))
        else:
            vs.append(np.zeros_like(vs[0]))
        vs.append(R.render("moire", alt, "sunset", dict(kd=0.3)))
        rows.append([cell(to_img(v), 300) for v in vs])
        y0, x0, sz = zoom_box(f)
        zrows.append([to_img(v[y0:y0 + sz, x0:x0 + sz]).resize((300, 300), Image.LANCZOS) for v in vs])
        labels.append(name)
    print("sheet:", grid(rows, heads, labels, out / "detail_moire.png", "M0 detail term (moire sunset, app signals c)",
                         300, 300 + 8 + 96 + 8), flush=True)
    print("sheet:", grid(zrows, heads, labels, out / "detail_zoom_moire.png",
                         "M0 detail term, zoom (384 px of 1024 shown at 300)", 300, 300), flush=True)


def crop_public(path: Path):
    """Lab crop rule (extract.py: YuNet face box x 2.4, nudged down), resized to 1024."""
    from extract import face_box, load, square_crop

    rgb = np.asarray(load(path))
    y0, x0, s = square_crop(*rgb.shape[:2], face_box(rgb))
    return cv2.resize(rgb[y0:y0 + s, x0:x0 + s], (1024, 1024), interpolation=cv2.INTER_AREA)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--public", type=Path, help="folder of public-domain portraits (no lab column)")
    ap.add_argument("--variants", action="store_true", help="only the weight-file variants sheets")
    ap.add_argument("--detail", action="store_true", help="only the detail-term sheets")
    args = ap.parse_args()
    public = args.public is not None
    out = OUT / "public" if public else OUT
    out.mkdir(parents=True, exist_ok=True)
    if public:
        srcs = sorted(p for p in args.public.iterdir() if p.suffix.lower() in (".jpg", ".jpeg", ".png", ".webp", ".tif", ".tiff"))
        items = [(p.stem, crop_public(p), None) for p in srcs]
    else:
        items = [(st, np.asarray(Image.open(ROOT / "signals" / st / "image.png").convert("RGB")), st) for st in LAB_ROWS]
    if args.variants:
        variants(items, out)
        return
    if args.detail:
        detail_variants(items, out)
        return
    photos, fields_by, nums = [], {}, {}
    for name, img, stem in items:
        renders, fields, raws, num = run_photo(name, img, stem)
        photos.append((name, img, renders))
        fields_by[name] = fields
        nums[name] = num
        print("sheet:", diag_sheet(name, img, fields, raws, out / f"diag_{name}.png"), flush=True)
    for look in LOOKS:
        print("sheet:", look_sheet(look, photos, out / f"{look[0]}_{look[1]}.png", public), flush=True)
        print("sheet:", zoom_sheet(look, photos, fields_by, out / f"zoom_{look[0]}_{look[1]}.png", public), flush=True)
    write_numbers(nums, out / "numbers.md", public)
    print((out / "numbers.md").read_text())


if __name__ == "__main__":
    main()
