"""signals -> DIY 2.5D Gaussian splat cloud (standard 3DGS .ply).

Usage:  uv run splats/make_ply.py lab1 lab2 [--block 2] [--fov 50]

Writes, per stem, into splats/viewer/ply/:
  <stem>.ply          surface splats oriented by Marigold normals ("none"/"dissolve"/"voxel")
  <stem>_strokes.ply  same positions, splats stretched along image structure ("strokes")
  <stem>.json         camera + orbit-centre metadata used by the viewer

Coordinate frame written to the PLY (three.js friendly, no flip needed in the viewer):
  camera at the origin looking down -z, x right, y UP, z toward the viewer.
  The pinhole camera that took the picture is therefore at (0,0,0) with the splats at z<0.

Layers (so oblique views have something behind / beside the head):
  subject layer : pixels where mask is on (+ edge-extruded margin), blocks of --block px
  background    : whole canvas incl. a padded margin; the region hidden behind the subject
                  is filled in (push-pull inpaint), pushed far behind the subject.
Extra per-splat property `subject` (1 = subject layer, 0 = background) is written; Spark
ignores it, the viewer's effects read it.
"""
import argparse, json, pathlib
import numpy as np, cv2

HERE = pathlib.Path(__file__).resolve().parent
SIG = HERE.parent / "signals"
OUT = HERE / "viewer" / "ply"
PAD = 192          # margin (original px) around the 1024 frame so oblique views have content
SH0 = 0.28209479177387814


# ---------------------------------------------------------------- helpers
def push_pull(img, valid, levels=9):
    """Smooth fill of img where valid==0 from valid neighbours (multi-scale normalised conv)."""
    img = img.astype(np.float32)
    if img.ndim == 2:
        img = img[..., None]
    w0 = valid.astype(np.float32)
    pyr = [(img * w0[..., None], w0)]
    for _ in range(levels):
        a, w = pyr[-1]
        if min(a.shape[:2]) < 4:
            break
        a2 = cv2.resize(a, (a.shape[1] // 2, a.shape[0] // 2), interpolation=cv2.INTER_AREA)
        w2 = cv2.resize(w, (w.shape[1] // 2, w.shape[0] // 2), interpolation=cv2.INTER_AREA)
        if a2.ndim == 2:
            a2 = a2[..., None]
        pyr.append((a2, w2))
    # coarse -> fine
    a, w = pyr[-1]
    cur = a / np.maximum(w, 1e-6)[..., None]
    for a, w in reversed(pyr[:-1]):
        up = cv2.resize(cur, (a.shape[1], a.shape[0]), interpolation=cv2.INTER_LINEAR)
        if up.ndim == 2:
            up = up[..., None]
        wc = np.clip(w * 4, 0, 1)[..., None]  # confidence of the level's own data
        own = a / np.maximum(w, 1e-6)[..., None]
        cur = wc * own + (1 - wc) * up
    return cur if cur.shape[-1] > 1 else cur[..., 0]


def pad(a, p=PAD, mode="edge"):
    cfg = [(p, p), (p, p)] + [(0, 0)] * (a.ndim - 2)
    return np.pad(a, cfg, mode=mode)


def block_mean(a, b):
    if b == 1:
        return a
    h, w = a.shape[:2]
    return a.reshape(h // b, b, w // b, b, *a.shape[2:]).mean(axis=(1, 3))


def smoothstep(e0, e1, x):
    t = np.clip((x - e0) / (e1 - e0), 0, 1)
    return t * t * (3 - 2 * t)


def quat_from_cols(t, u, n):
    """Rotation matrices with columns t,u,n (N,3 each, right-handed) -> quaternions (w,x,y,z)."""
    R = np.stack([t, u, n], axis=-1)  # (N,3,3), columns = axes
    m00, m01, m02 = R[:, 0, 0], R[:, 0, 1], R[:, 0, 2]
    m10, m11, m12 = R[:, 1, 0], R[:, 1, 1], R[:, 1, 2]
    m20, m21, m22 = R[:, 2, 0], R[:, 2, 1], R[:, 2, 2]
    q = np.zeros((R.shape[0], 4), np.float64)
    tr = m00 + m11 + m22
    # robust branchy conversion, vectorised
    c0 = tr > 0
    c1 = (~c0) & (m00 >= m11) & (m00 >= m22)
    c2 = (~c0) & (~c1) & (m11 >= m22)
    c3 = ~(c0 | c1 | c2)
    s = np.sqrt(np.maximum(tr[c0] + 1, 1e-12)) * 2
    q[c0] = np.stack([0.25 * s, (m21[c0] - m12[c0]) / s, (m02[c0] - m20[c0]) / s, (m10[c0] - m01[c0]) / s], 1)
    s = np.sqrt(np.maximum(1 + m00[c1] - m11[c1] - m22[c1], 1e-12)) * 2
    q[c1] = np.stack([(m21[c1] - m12[c1]) / s, 0.25 * s, (m01[c1] + m10[c1]) / s, (m02[c1] + m20[c1]) / s], 1)
    s = np.sqrt(np.maximum(1 + m11[c2] - m00[c2] - m22[c2], 1e-12)) * 2
    q[c2] = np.stack([(m02[c2] - m20[c2]) / s, (m01[c2] + m10[c2]) / s, 0.25 * s, (m12[c2] + m21[c2]) / s], 1)
    s = np.sqrt(np.maximum(1 + m22[c3] - m00[c3] - m11[c3], 1e-12)) * 2
    q[c3] = np.stack([(m10[c3] - m01[c3]) / s, (m02[c3] + m20[c3]) / s, (m12[c3] + m21[c3]) / s, 0.25 * s], 1)
    return (q / np.linalg.norm(q, axis=1, keepdims=True)).astype(np.float32)


def norm(v):
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-8)


def structure_dirs(gray, sigma=6.0):
    """Per-pixel stroke direction (unit (dx,dy) in image px, y down): perpendicular to the
    luminance gradient, from a smoothed structure tensor. Large-scale tensor fills flat areas."""
    g = cv2.GaussianBlur(gray, (0, 0), 1.2)
    gx = cv2.Sobel(g, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(g, cv2.CV_32F, 0, 1, ksize=3)
    jxx, jxy, jyy = gx * gx, gx * gy, gy * gy
    def sm(a, s):
        return cv2.GaussianBlur(a, (0, 0), s)
    # fine tensor + coarse tensor so flat regions inherit a coherent direction
    Jxx = sm(jxx, sigma) + 0.15 * sm(jxx, sigma * 4)
    Jxy = sm(jxy, sigma) + 0.15 * sm(jxy, sigma * 4)
    Jyy = sm(jyy, sigma) + 0.15 * sm(jyy, sigma * 4)
    theta = 0.5 * np.arctan2(2 * Jxy, Jxx - Jyy)       # dominant gradient angle
    tx, ty = -np.sin(theta), np.cos(theta)             # perpendicular = along the edge
    coh = np.sqrt((Jxx - Jyy) ** 2 + 4 * Jxy ** 2) / np.maximum(Jxx + Jyy, 1e-6)
    return np.stack([tx, ty], -1).astype(np.float32), coh.astype(np.float32)


# ---------------------------------------------------------------- build
def depth_to_z(d, z1=0.45, z05=0.80):
    """Relative inverse depth (1 = nearest) -> metres, linear in disparity.
    d=1 -> z1, d=0.5 -> z05, so the face (d~0.7..0.95) spans ~12 cm of relief."""
    inv1, inv05 = 1 / z1, 1 / z05
    b = (inv1 - inv05) / 0.5
    a = inv1 - b
    return 1.0 / np.maximum(a + b * d, 1e-3)


def build(stem, block, fov_deg, bg_block):
    sd = SIG / stem
    img = cv2.cvtColor(cv2.imread(str(sd / "image.png")), cv2.COLOR_BGR2RGB).astype(np.float32) / 255
    depth = np.load(sd / "depth_hd.npy").astype(np.float32)
    mask = cv2.imread(str(sd / "mask.png"), cv2.IMREAD_GRAYSCALE).astype(np.float32) / 255
    nrm = np.load(sd / "normals.npy").astype(np.float32)
    H, W = depth.shape
    f = (W / 2) / np.tan(np.radians(fov_deg) / 2)
    cx = cy = W / 2  # principal point in ORIGINAL pixel coords; padded canvas shifted by PAD

    # ---- subject-side canvas (padded: edge-extruded so the body doesn't end in a cut)
    m_core = cv2.erode((mask > 0.5).astype(np.uint8), np.ones((3, 3), np.uint8), iterations=2).astype(np.float32)
    # defringe: replace colour near the matte edge by colour pushed outward from the interior
    img_def = push_pull(img, m_core)
    ring = cv2.dilate((mask > 0.02).astype(np.uint8), np.ones((3, 3), np.uint8), iterations=2).astype(np.float32)
    img_sub = np.where((m_core > 0)[..., None], img, img_def)
    img_sub = np.where((ring > 0)[..., None], img_sub, img)  # irrelevant outside the matte
    # colour margin: smooth fill (no streaks), then blend toward edge replicate a little
    valid_in = np.zeros((H + 2 * PAD, W + 2 * PAD), np.float32)
    valid_in[PAD:-PAD, PAD:-PAD] = 1
    canvas_img = np.zeros((H + 2 * PAD, W + 2 * PAD, 3), np.float32)
    canvas_img[PAD:-PAD, PAD:-PAD] = img_sub
    fill = push_pull(canvas_img, valid_in)
    rep = pad(img_sub)
    # edge-replicated rows/cols of a sharp photo give streaks; smooth them
    rep = cv2.GaussianBlur(rep, (0, 0), 10)
    img_sub_p = np.where(valid_in[..., None] > 0, canvas_img, 0.5 * fill + 0.5 * rep)
    mask_p = pad(mask)
    # keep only the extruded continuation where the subject actually touches the frame border
    depth_p = pad(depth)
    nrm_p = pad(nrm)
    nrm_p = cv2.GaussianBlur(nrm_p, (0, 0), 1.5)
    nrm_p = norm(nrm_p)

    # ---- background canvas (subject region inpainted, padded)
    hid = cv2.dilate((mask > 0.02).astype(np.uint8), np.ones((3, 3), np.uint8), iterations=7).astype(np.float32)
    bgvalid = 1 - hid
    bg_img_in = push_pull(img, bgvalid)
    bg_d_in = push_pull(depth, bgvalid)
    bg_img_p = np.zeros_like(canvas_img)
    bg_img_p[PAD:-PAD, PAD:-PAD] = bg_img_in
    bg_img_p = np.where(valid_in[..., None] > 0, bg_img_p,
                        push_pull(np.where(valid_in[..., None] > 0, bg_img_p, 0), valid_in))
    bg_d_p = np.zeros(valid_in.shape, np.float32)
    bg_d_p[PAD:-PAD, PAD:-PAD] = bg_d_in
    bg_d_p = np.where(valid_in > 0, bg_d_p, push_pull(np.where(valid_in > 0, bg_d_p, 0), valid_in))
    # bg depth -> far behind the subject, limited relief
    dn = np.clip(bg_d_p / 0.5, 0, 1)                      # 1 = nearest part of the background
    Z_subj_ref = float(np.percentile(depth_to_z(depth[mask > 0.5]), 99))   # back of the subject
    Zbg = (Z_subj_ref + 0.45) + 0.55 * (1 - dn)
    Zbg = cv2.GaussianBlur(Zbg, (0, 0), 6)

    # ---- orbit centre = pixel near the face centre of the crop
    fcx, fcy = 512, 470
    win = depth[fcy - 40:fcy + 40, fcx - 40:fcx + 40]
    zc = float(depth_to_z(np.median(win)))
    centre = [(fcx - cx) / f * zc, -(fcy - cy) / f * zc, -zc]

    # ---------------- subject splats
    b = block
    Ho, Wo = mask_p.shape
    m_b = block_mean(mask_p, b)
    sel = m_b > 0.3
    ys, xs = np.nonzero(sel)
    img_b = block_mean(img_sub_p, b)
    d_b = block_mean(depth_p, b)
    n_b = norm(block_mean(nrm_p, b))
    # original-pixel coordinates (canvas coords - PAD) of the block centres
    u = (xs + 0.5) * b - PAD
    v = (ys + 0.5) * b - PAD
    Zs = depth_to_z(d_b[ys, xs])
    pos_s = np.stack([(u - cx) / f * Zs, -(v - cy) / f * Zs, -Zs], 1)
    col_s = img_b[ys, xs]
    # fade the edge-extruded margin out so the body doesn't end in a hard slab
    outside = np.maximum.reduce([-(xs + 0.5) * b + PAD, (xs + 0.5) * b - PAD - W,
                                 -(ys + 0.5) * b + PAD, (ys + 0.5) * b - PAD - H, np.zeros(len(xs))])
    fade = 1 - smoothstep(0, PAD * 0.95, outside)
    alpha_s = 0.985 * smoothstep(0.3, 0.8, m_b[ys, xs]) * fade
    nn = n_b[ys, xs]
    n3 = np.stack([nn[:, 0], -nn[:, 1], nn[:, 2]], 1)      # y down -> y up
    n3 = norm(n3)
    # geometric normal from the back-projected block grid (closes gaps where the depth is steep)
    Zg = depth_to_z(d_b)
    Zg = cv2.GaussianBlur(Zg, (0, 0), 1.0)
    gy_, gx_ = np.mgrid[0:Zg.shape[0], 0:Zg.shape[1]]
    ug = (gx_ + 0.5) * b - PAD
    vg = (gy_ + 0.5) * b - PAD
    P3 = np.stack([(ug - cx) / f * Zg, -(vg - cy) / f * Zg, -Zg], -1).astype(np.float32)
    dxp = np.gradient(P3, axis=1)
    dyp = np.gradient(P3, axis=0)
    ng = norm(np.cross(dyp, dxp))
    ng = ng[ys, xs]
    # keep normals facing the camera (and not grazing, which would give needle splats)
    vdir = norm(-pos_s)
    ngv = np.einsum("ij,ij->i", ng, vdir)
    use_g = (ngv > 0.2)[:, None]                            # sane geometric normal -> blend it in
    n3 = norm(np.where(use_g, 0.5 * n3 + 0.5 * ng, n3))
    c = np.einsum("ij,ij->i", n3, vdir)
    flip = c < 0
    n3[flip] *= -1
    # blend grazing normals toward the view direction
    c = np.abs(np.einsum("ij,ij->i", n3, vdir))
    gz = smoothstep(0.15, 0.45, c)[:, None]
    n3 = norm(gz * n3 + (1 - gz) * vdir)
    cosv = np.clip(np.einsum("ij,ij->i", n3, vdir), 0.3, 1)
    px = b * Zs / f                                         # world size of one block at depth
    sig0 = 0.66 * px
    tb = norm(np.cross(n3, vdir))                           # perpendicular to tilt: not stretched
    degenerate = np.linalg.norm(np.cross(n3, vdir), axis=1) < 1e-4
    tb[degenerate] = np.array([1, 0, 0])
    tt = norm(np.cross(n3, tb))                             # along the tilt: stretched by 1/cos
    # tb x tt = n3
    sc_s = np.stack([sig0, sig0 / cosv, sig0 * 0.12], 1)
    rot_s = quat_from_cols(tb, tt, n3)
    # strokes: orientation from structure tensor of the (sharp) photo on the padded canvas
    gray_p = cv2.cvtColor(np.clip(img_sub_p, 0, 1), cv2.COLOR_RGB2GRAY)
    dirs_p, coh_p = structure_dirs(gray_p, sigma=5.0)
    dd = dirs_p[ys * b + b // 2, xs * b + b // 2]
    cohs = coh_p[ys * b + b // 2, xs * b + b // 2]
    d3 = np.stack([dd[:, 0], -dd[:, 1], np.zeros(len(dd))], 1)
    t_major = d3 - np.einsum("ij,ij->i", d3, n3)[:, None] * n3
    t_major = norm(t_major)
    t_minor = norm(np.cross(n3, t_major))
    rng = np.random.default_rng(7)
    L = (3.6 + 2.2 * (1 - cohs)) * (0.8 + 0.4 * rng.random(len(xs)))   # stroke length multiplier
    sc_s_str = np.stack([sig0 * L, sig0 * 0.7, sig0 * 0.12], 1)
    rot_s_str = quat_from_cols(t_major, t_minor, n3)
    # painterly colour: slight blur + per-stroke luminance jitter
    img_soft = cv2.GaussianBlur(img_sub_p, (0, 0), 1.2)
    col_s_str = block_mean(img_soft, b)[ys, xs]
    jit = (rng.random((len(xs), 1)) - 0.5) * 0.16
    col_s_str = np.clip(col_s_str + jit, 0, 1)

    # ---------------- background splats
    bb = bg_block
    Hb, Wb = valid_in.shape
    ys2, xs2 = np.mgrid[0:Hb // bb, 0:Wb // bb]
    ys2, xs2 = ys2.ravel(), xs2.ravel()
    u2 = (xs2 + 0.5) * bb - PAD
    v2 = (ys2 + 0.5) * bb - PAD
    Zb = block_mean(Zbg, bb)[ys2, xs2]
    pos_b = np.stack([(u2 - cx) / f * Zb, -(v2 - cy) / f * Zb, -Zb], 1)
    col_b = block_mean(bg_img_p, bb)[ys2, xs2]
    px2 = bb * Zb / f
    sig_b = 0.68 * px2
    n_bg = np.tile(np.array([[0, 0, 1.0]]), (len(xs2), 1))
    vd_b = norm(-pos_b)
    nbg = norm(0.35 * n_bg + 0.65 * vd_b)
    tb2 = norm(np.cross(nbg, vd_b + np.array([1e-4, 0, 0])))
    tt2 = norm(np.cross(nbg, tb2))
    sc_b = np.stack([sig_b, sig_b, sig_b * 0.12], 1)
    rot_b = quat_from_cols(tb2, tt2, nbg)
    # bg strokes
    gray_b = cv2.cvtColor(np.clip(bg_img_p, 0, 1), cv2.COLOR_RGB2GRAY)
    dirs_b, coh_b = structure_dirs(gray_b, sigma=8.0)
    dd2 = dirs_b[ys2 * bb + bb // 2, xs2 * bb + bb // 2]
    d32 = np.stack([dd2[:, 0], -dd2[:, 1], np.zeros(len(dd2))], 1)
    tm2 = norm(d32 - np.einsum("ij,ij->i", d32, nbg)[:, None] * nbg)
    tn2 = norm(np.cross(nbg, tm2))
    L2 = 3.2 * (0.8 + 0.4 * rng.random(len(xs2)))
    sc_b_str = np.stack([sig_b * L2, sig_b * 0.9, sig_b * 0.12], 1)
    rot_b_str = quat_from_cols(tm2, tn2, nbg)
    col_b_str = np.clip(block_mean(cv2.GaussianBlur(bg_img_p, (0, 0), 3.0), bb)[ys2, xs2]
                        + (rng.random((len(xs2), 1)) - 0.5) * 0.06, 0, 1)

    # ---- outer background ring: huge soft splats far beyond the padded canvas (oblique / orbit views)
    OB = 16
    PAD_T = 1600
    big = 1024 + 2 * PAD_T
    bigvalid = np.zeros((big, big), np.float32)
    bigvalid[PAD_T - PAD:PAD_T + 1024 + PAD, PAD_T - PAD:PAD_T + 1024 + PAD] = 1
    bigimg = np.zeros((big, big, 3), np.float32)
    bigimg[PAD_T - PAD:PAD_T + 1024 + PAD, PAD_T - PAD:PAD_T + 1024 + PAD] = bg_img_p
    bigZ = np.zeros((big, big), np.float32)
    bigZ[PAD_T - PAD:PAD_T + 1024 + PAD, PAD_T - PAD:PAD_T + 1024 + PAD] = Zbg
    # coarse push-pull on a 1/OB version (cheap, and the ring is blurry anyway)
    sm_img = cv2.resize(bigimg, (big // OB, big // OB), interpolation=cv2.INTER_AREA)
    sm_val = cv2.resize(bigvalid, (big // OB, big // OB), interpolation=cv2.INTER_AREA)
    sm_Z = cv2.resize(bigZ, (big // OB, big // OB), interpolation=cv2.INTER_AREA)
    sm_img = np.where(sm_val[..., None] > 0.99, sm_img / np.maximum(sm_val, 1e-6)[..., None], 0)
    sm_Z = np.where(sm_val > 0.99, sm_Z, 0)
    ok = (sm_val > 0.99).astype(np.float32)
    fill_img = push_pull(sm_img, ok)
    fill_Z = push_pull(sm_Z, ok)
    oy, ox = np.nonzero(ok == 0)
    uo = (ox + 0.5) * OB - PAD_T
    vo = (oy + 0.5) * OB - PAD_T
    Zo = fill_Z[oy, ox]
    pos_o = np.stack([(uo - cx) / f * Zo, -(vo - cy) / f * Zo, -Zo], 1)
    col_o = fill_img[oy, ox]
    sig_o = 0.72 * OB * Zo / f
    vd_o = norm(-pos_o)
    tb3 = norm(np.cross(vd_o, np.array([0, 1.0, 0])))
    tt3 = norm(np.cross(vd_o, tb3))
    sc_o = np.stack([sig_o, sig_o, sig_o * 0.12], 1)
    rot_o = quat_from_cols(tb3, tt3, vd_o)

    def pack(pos, col, alpha, sc, rot, subj):
        return dict(pos=pos, col=col, alpha=np.broadcast_to(alpha, (len(pos),)), sc=sc, rot=rot,
                    subj=np.full(len(pos), subj, np.float32))

    plain = [pack(pos_s, col_s, alpha_s, sc_s, rot_s, 1.0), pack(pos_b, col_b, 0.985, sc_b, rot_b, 0.0),
             pack(pos_o, col_o, 0.985, sc_o, rot_o, 0.0)]
    stroke = [pack(pos_s, col_s_str, np.clip(alpha_s * 0.97, 0, 1), sc_s_str, rot_s_str, 1.0),
              pack(pos_b, col_b_str, 0.97, sc_b_str, rot_b_str, 0.0),
              pack(pos_o, col_o, 0.985, sc_o, rot_o, 0.0)]
    meta = dict(stem=stem, fov=fov_deg, f=f, centre=centre, zFace=zc, zBgNear=float(Zbg.min()),
                nSubject=int(len(pos_s)), nBackground=int(len(pos_b) + len(pos_o)), block=block, bgBlock=bg_block)
    return plain, stroke, meta


def write_ply(path, parts):
    cat = lambda k: np.concatenate([np.asarray(p[k], np.float32) for p in parts], 0)
    pos, col, alpha, sc, rot, subj = (cat(k) for k in ["pos", "col", "alpha", "sc", "rot", "subj"])
    n = len(pos)
    names = ["x", "y", "z", "nx", "ny", "nz", "f_dc_0", "f_dc_1", "f_dc_2", "opacity",
             "scale_0", "scale_1", "scale_2", "rot_0", "rot_1", "rot_2", "rot_3", "subject"]
    a = np.clip(alpha, 1e-4, 1 - 1e-4)
    data = np.concatenate([
        pos, np.zeros((n, 3), np.float32),
        ((col - 0.5) / SH0).astype(np.float32),
        np.log(a / (1 - a))[:, None].astype(np.float32),
        np.log(np.maximum(sc, 1e-6)).astype(np.float32),
        rot, subj[:, None]], 1).astype("<f4")
    assert data.shape[1] == len(names)
    header = "ply\nformat binary_little_endian 1.0\nelement vertex %d\n" % n
    header += "".join("property float %s\n" % k for k in names) + "end_header\n"
    with open(path, "wb") as fh:
        fh.write(header.encode("ascii"))
        fh.write(data.tobytes())
    return n


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("stems", nargs="+")
    ap.add_argument("--block", type=int, default=2, help="subject layer block size in px (1 = per pixel)")
    ap.add_argument("--bg-block", type=int, default=4)
    ap.add_argument("--fov", type=float, default=50)
    a = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    for stem in a.stems:
        plain, stroke, meta = build(stem, a.block, a.fov, a.bg_block)
        n = write_ply(OUT / f"{stem}.ply", plain)
        write_ply(OUT / f"{stem}_strokes.ply", stroke)
        meta["n"] = n
        (OUT / f"{stem}.json").write_text(json.dumps(meta, indent=1))
        print(stem, n, "splats", meta)
