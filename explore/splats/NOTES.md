# Gaussian-splat portraits (DIY 2.5D cloud + Spark viewer)

Photo signals (image, depth, mask, normals) -> one Gaussian per 2x2 pixel block -> standard 3DGS `.ply`
-> Spark (three.js) viewer with four stylisations -> headless Chrome screenshots -> contact sheet.
Nothing is uploaded: the viewer only fetches libraries from a CDN; PLYs and renders stay local.

## Run

```bash
cd explore   # from the repo root

# 1. signals -> PLY (about 2 s per photo). Writes splats/viewer/ply/<stem>{.ply,_strokes.ply,.json}
uv run splats/make_ply.py lab1 lab2          # --block 1 = per pixel (~4x splats, very slow to render)

# 2. render PNGs (first time only: cd splats && npm install). ~45-60 s per 1024px shot (software GL)
node splats/render.mjs lab1 lab2             # all 9 default shots per photo
node splats/render.mjs lab1 --effects voxel --yaws 0,20     # subset
node splats/render.mjs lab1 --only none_35,strokes_0        # explicit effect_yaw list

# 3. contact sheets
uv run splats/sheet.py lab1 lab2             # -> out/splats/<stem>_splats.png
```

Outputs: `out/splats/<stem>/<effect>_<yaw>.png`, `out/splats/<stem>_splats.png`.

Manual browsing: `node splats/render.mjs --serve`, then open e.g.
`http://127.0.0.1:8765/index.html?ply=ply/lab1.ply&effect=dissolve&yaw=20&pitch=0`
(without `shot=1` it shows a small HUD and renders continuously).

### Viewer query params
`ply` (relative path), `effect` = none | dissolve | voxel | strokes, `yaw`/`pitch` (degrees; the camera orbits the
face centre, +yaw = camera moves to the viewer's right), `zoom`, `size` (canvas px), `seed` (noise), `shot=1`
(hide HUD, paced frames), and for external clouds `flip`, `dist` (see below).

## Rendering an arbitrary external 3DGS `.ply` (fal, SHARP, TripoSplat, ...)

```bash
node splats/render.mjs --ply out/fal/lab1/idol/model_mesh.ply \
     --out out/fal/lab1/idol_splats \
     --effects none,dissolve,voxel,strokes --yaws 0,20,35 [--pitch 0] [--flip] [--dist 1] [--zoom 1]
```

* Output: `<out>/<effect>_<yaw>.png`. The file is streamed to the page via `/__ext/model.ply`; nothing is copied.
* With no `<name>.json` beside the file the viewer switches to **fit mode**: it takes the robust centre (median of
  opaque splats) and 95th-percentile radius of the cloud, puts the camera on +z at the distance that frames that
  sphere (FOV 50), and orbits it. Effect sizes (dissolve drift, voxel grid, field extents) scale with that radius.
* `--flip` if the model is upside down (y-down / COLMAP-style PLYs). `--dist 0.8` zooms in.
* `fal idol` `model_mesh.ply`: header checked, it is a standard 3DGS PLY (binary little-endian, 524,288 vertices,
  x y z nx ny nz f_dc_0..2 opacity scale_0..2 rot_0..3, no `f_rest_*`). It loads fine, but it is **y-down and
  the face points toward +x**, so use `--flip --yaws 90` for a frontal view (yaw 0 shows the right-hand profile,
  upside down without `--flip`). Verified: `--flip --effects none,voxel --yaws 90` renders a recognisable frontal bust
  (out/splats/fal_idol_lab1/); it only fills ~45 % of the frame, so add `--dist 0.65` for avatar framing. 524K splats make each shot ~90-100 s in software GL.
* The viewer's own parser accepts any binary_little_endian PLY with those property names (extra properties and
  non-float types are fine). ASCII PLYs and compressed PLY are not handled by the effects path.
* Limits for external clouds: `none` and the effects all go through the JS parser (not Spark's loader). `strokes`
  has no source image, so it falls back to elongating each splat along its own longest axis (x3) with a little colour
  jitter; it is a weak imitation of the portrait strokes.

## Versions pinned (viewer/index.html import map, exact, via jsDelivr)
* three **0.180.0** (Sep 2025) incl. `three/addons/` (Spark imports `three/addons/postprocessing/Pass.js`)
* @sparkjsdev/spark **2.4.0** (published 2026-10-20), `dist/spark.module.min.js`. Spark's README pins three 0.180.0
  for CDN use; its peer range is `>=0.180.0`.
* playwright-core 1.58.0 (npm, `splats/package.json`) driving the installed Google Chrome
  (`/Applications/Google Chrome.app`, override with `CHROME=...`) with `--use-angle=swiftshader` (software WebGL2).
  No browser download needed.

## How the cloud is built (make_ply.py)
* Pinhole camera at the origin, FOV 50 deg, y-up, z toward viewer, so the PLY needs no flip in three.js.
* Pseudo-depth: Z = 1 / (a + b*d), linear in the relative inverse depth d; d=1 -> 0.45 m, d=0.5 -> 0.80 m. The face
  spans about 12 cm of relief. Background Z is pushed to (back of subject + 0.45 m) .. +1.0 m, flatter than the real scene.
* Layers: (1) **subject** = mask pixels at 2x2 blocks (matte eroded, edge colours replaced by push-pull fill to kill
  background fringes, soft opacity from the matte), plus a 192 px edge-extruded margin that fades out so the body does
  not end in a cut at oblique angles; (2) **background** at 4x4 blocks over the padded canvas with the region behind
  the subject inpainted (push-pull), so rotating reveals background instead of holes; (3) **outer ring** of huge soft
  splats (16 px blocks, out to a 4224 px canvas) so orbit views never see the void. Per-splat `subject` flag (1/0) is written;
  Spark ignores it, the effects use it.
* Orientation: normals = 50/50 blend of Marigold normals and normals from the back-projected depth grid (the latter
  closes gaps where the geometry is steep; used only where it faces the camera sanely), grazing normals eased toward the
  view direction. Each splat is a flat disc (thickness 0.12 sigma) stretched by 1/cos(tilt) (capped 3.3x) along the tilt.
* `_strokes.ply`: same positions; major axis along the structure-tensor edge direction (perpendicular to the luminance
  gradient, tensor sigma 5 px + a 4x larger scale so flat areas inherit a direction), length 3.6..5.8x, colour from a
  slightly blurred image plus +-8 % luminance jitter. Stored in the rotation quaternions, so it is a plain PLY.
* Splat counts: ~400K (lab1), ~370K (lab2), of which ~60K are the soft outer ring. Over the 262K guide; Spark handles it fine.

## Effects (JS-side edits in viewer/main.js, rebuilt into a SplatMesh via `constructSplats`)
* `none`: Spark's own PLY loader (so it also proves compatibility). Oblique views at yaw 20 / 35.
* `dissolve`: lower-left of the subject, shaped by 3D fbm noise, breaks apart: survival probability falls with the
  dissolve amount, survivors drift (left/down + noise) and become round, larger particles. Background untouched.
* `voxel`: positions snapped to a 7.5 mm grid (subject) / 35 mm (background), colours averaged per cell, posterised to
  7 levels with a saturation boost, background dimmed. Spark's `falloff=0` makes each splat a flat disc (bead /
  confetti look, not true cubes).
* `strokes`: loads `<stem>_strokes.ply` (see above); no JS edit.

## Known limits
* Honest 2.5D: one depth layer. Past about 20 deg yaw the face shows ripple/moire bands on steep surfaces (cheek edge,
  ear, silhouette edges) and the far side of the head is simply missing (smeared background). 35 deg is the practical maximum
  and already shows stretching; pitch changes are worse for the chin/neck.
* Straight-on is a little softer than the photo (2x2 blocks, each Gaussian ~0.66 px sigma). `--block 1` sharpens but
  quadruples the count.
* Depth and normals come from different models and can disagree; thin protruding parts (ears) can look pasted-on obliquely.
* Software GL is slow (45-100 s per shot). Spark sorts on a worker; renders wait until two consecutive screenshots
  are byte-identical.
* Voxel is round beads, not cubes. Dissolve parameters are tuned by eye on these two photos; fields assume the face is
  near the crop centre.
* The orbit centre is a fixed pixel (512, 470) of the face-centred crop, not a detected landmark.
* PLY positions are stored as float32, but Spark packs them to float16 internally when loading a PLY (about 1 mm
  at 1 m), which is visible only at extreme zoom.
