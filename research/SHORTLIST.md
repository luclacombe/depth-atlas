# Shortlist v1 (synthesis of research/01-04)

Pattern across all four reports: the **depth map is the backbone**. The strongest picks from 2D, 3D and splats all
run on depth (+ mask + normals). So v1 = one shared signal base + 5 effects that reuse it.

## Base toolkit (signals)

| Signal | Browser (app) | Python (exploration) | Notes |
|---|---|---|---|
| Depth | Depth Anything V2 Small, `onnx-community/depth-anything-v2-small` (Apache-2.0) | DA3-Mono-Large (Apache) | DA V2 Base/Large and DA3 Large/Giant are NC: exploration only, never bundled |
| Mask | BiRefNet-lite fp16 (MIT); MODNet (Apache) fallback | BiRefNet | Stock BiRefNet ONNX reportedly broken on WebGPU: test early. RMBG-2.0 is NC |
| Normals | Derived from smoothed depth gradient | Marigold normals v1-1 (compare against derived) | Free in browser |
| Landmarks | MediaPipe Face Landmarker (Apache) | MediaPipe | Parked for v1, needed later (string art eyes, crystal mask) |

Runtime: transformers.js (pinned version), WebGPU with WASM fallback, weights from HF CDN + Cache API.

## v1 effects (5)

| # | Effect | Track | Signals | Route | Effort | Why it's in |
|---|---|---|---|---|---|---|
| 1 | **Relief Rivers**: ~30 thick depth-displaced ridgelines, hillshade from normals, sunset palette | 2D | depth, normals, mask | fragment shader / canvas | S | Top 2D pick, very legible at 40px |
| 2 | **Ink + paint**: XDoG lines over Kuwahara, flat masked background | 2D | luminance, mask | shader | S | Safe default; proves the mask branch |
| 3 | **Relief engine**: depth mesh with swappable materials (paper-cut layers, clay; coin dropped per user) | 3D | depth, normals, mask | three.js (Blender for hero renders) | M | Top 3D pick; coin fits the circle crop |
| 4 | **Depth-splat sculpture + noise dissolve**: own depth->splat cloud, oblique view, half dissolving to particles (+ voxel/confetti quantise as a free variant) | Splats | depth, image, mask | Spark (three.js) | M | Top splat pick, no licence risk |
| 5 | **Gradient-flow brush strokes**: splats generated as oriented strokes along image structure | Splats | image, normals/structure tensor | Spark | M | Most novel look; "splats as a medium" |

## Parked (good, later)
Physarum "Living Silhouette", Hyperbolic Halo, string art, Gray-Scott, Voronoi shatter, liquid chrome SDF,
MediaPipe crystal mask, AI restyle via fal (Flux depth / Kontext), image-to-splat bake-off (SHARP is research-only;
TripoSplat $0.05 on fal), full image-to-3D (TRELLIS.2).

## Build approach
4 of 5 effects are shaders/three.js, so building them in Python first and porting would mean doing the work twice.
Instead:
1. Python (uv) extracts high-quality signals once -> PNG/EXR (depth, mask, normals).
2. A minimal Vite + React + TS playground loads those signal images and renders the effects live with sliders.
   This is already app v0's renderer.
3. Later, swap Python-extracted signals for in-browser models (the "upload any photo" part).
Contact sheet = screenshots from the playground at full size + 40px circle.

## Exploration round 1 (2026-11-27): explore/
User asked for: raw depth map, depth + processing, and more weird maths / ML vision / pattern / noise.
Run on all 7 test photos. Code: explore/extract.py (DA-V2-Large depth, BiRefNet-portrait mask via rembg,
YuNet face crop), explore/effects.py (depth family), explore/weird.py (weird batch). Sheets: explore/out/*_sheet.png, *_weird.png
- Depth family (11): raw_scene, raw_subject (histogram-equalised), terraces, topo_lines, terrain_map, clay,
  bayer_dither, halftone, ridgelines, noise_warp_topo, sunset_ramp
- Weird batch (12): reaction_diffusion (Gray-Scott, feed from luminance), lic (line integral convolution on
  structure tensor), dino_pca (DINOv2 features -> PCA RGB), superpixels (SLIC), voronoi_glass (edge-weighted),
  moire (depth-phase-shifted gratings), spiral (single Archimedean line), fourier_phase (phase-only recon),
  truchet (orientation from depth slope), flow_lines (depth isolines + noise), pixel_sort (depth-gated), ink_paint (XDoG + Kuwahara)
- My early read: strongest = clay, terrain_map, topo_lines, flow_lines, spiral, moire, lic, reaction_diffusion, dino_pca.
- Known issue: on lab4 the face is low in the frame, so the crop can't centre it (would need padding).

## Round 2 (2026-11-27): explore/extract2.py + explore/round2.py -> explore/out/r2/
User favourites from round 1: raw scene/subject, clay, topo lines, terrain map, bayer dither, sunset ramp,
dino pca, moire, fourier phase. Feedback: wants MORE DETAIL; clay "cool but not as is" (needs added processing);
loves the wackiness + texture of dino and moire.
- Sharper signals: depth_hd (DA-V2-Large at 518 + 1036 input, low-freq from first, high-freq from second);
  Marigold normals v1-1 (diffusers 0.35, fp16 on MPS, ~1 min/photo) -> huge detail gain for anything lit.
- raw_relief: depth + high-passed Frankot-Chellappa integration of Marigold normals + CLAHE. Most detailed depth map.
- HD favourites: raw_scene_hd, raw_subject_hd, raw_relief, normal_map, clay_hd, topo_hd, terrain_hd, bayer_hd, sunset_hd,
  dino_hd (1344 input, 4 half-patch shifts averaged, guided-filter upsampling), dino_texture (single pass, textured),
  dino_blocks (PCs 3-5, coarse grid), moire_hd
- Clay+: studio (3 coloured lights), chrome (reflection into procedural sunset), foil (thin-film iridescence),
  scan (structured-light stripes), engraved (clay + contours), clay_dino, clay_dither, xray (fresnel rim)
- Weird+: moire_radial, moire_rgb (3 gratings/channels), fourier_rgb (phase-only of photo/depth/normals),
  fourier_swap (photo amplitude + depth phase), fourier_bandpass, dino_moire, dino_topo (contours of DINO PC1)
- My read: standouts = raw_relief, normal_map, clay_studio, clay_foil, clay_engraved, clay_dither, moire_rgb, moire_radial, dino_texture.
  Weak: fourier_swap (cloudy), clay_scan stripes too fine at small size.

## Round 3 (2026-11-27): explore/round3.py -> explore/out/r3/
User favourites from round 2: raw_scene_hd, topo_hd, moire_hd (top favourite), dino_hd, fourier_rgb, fourier_swap,
moire_radial; also normal_map (a bit too vibrant). Feedback: moire loses detail and subject/bg separation unclear;
raw_scene has clear separation but little face detail -> combine. Topo too dark. Fourier a bit messy -> cleaner.
DINO colour loved but loses detail; clay_dino looked "painted on". Wants more done with normal map.
- Moire: phase = scene depth (bg: few broad fringes, dimmed) + subject depth + gently smoothed relief detail;
  2x supersampled; HORIZONTAL gratings (theta=0 -> lines along x; user's favourite). Variants scene / split (bg 60deg) /
  fine (silhouette only) / duo (warm subject, teal bg). Too much relief detail (kd>0.2) turns hair into noise.
- Topo: light (cream + ink), neon (glow, lighter navy), bands (pastel); faint scene-depth contours in bg.
- Fourier clean: bilateral denoise -> mirror-padded FFT (kills wrap-around cross artifacts) -> phase-only ->
  subtract median noise floor -> smoothstep. Reads as neon line drawing. swap_clean still cloudy (inherent).
- DINO: Lab merge: L from photo (CLAHE) or relief depth, a/b from DINO -> colour kept, detail back.
  dino_segments: k-means (k=10) on 6 DINO comps -> poster/screenprint look.
- Normal: soft (desaturated, bg kept dim), palette (azimuth -> looping sunset palette), facets (k-means on
  directions), dither (8-colour RGB Bayer).

## Side exploration: topo colour variants (2026-11-27): explore/topo_variants.py -> explore/out/topo/
User likes topo_light most but finds it a bit too light. Run on lab2 only; sheet rendered on GitHub dark bg.
- GitHub dark (Primer palette #0d1117 canvas): gh_mono (fg majors / muted minors), gh_accent (blue->purple->pink by depth),
  gh_engraving (line weight from photo brightness: brings features back).
- Experimental: sand, charcoal, engraving (weight from darkness), blueprint, riso (pink+blue misregistered, multiply),
  gold, thermal, lime_violet, dino_lines, dino_fill_lines, normal_lines, photo_lines, bands_duo.
- Fixes: contours offset +0.5 level (flat clipped depth regions were landing ON a line -> solid wedges);
  lines fade where |grad v| > 0.7 levels/px (silhouette halos).
- Background detail (follow-up): scene_lines now = depth equalised over the background only (n=40) + integrated
  Marigold-normal detail + contours of photo brightness (catches sky/clouds, which have no depth). Bg ink colours
  raised in contrast per variant (e.g. GitHub muted #7d8590 instead of border grey). Also rendered on lab1.

## Side exploration: thin bands (2026-11-27): explore/bands_variants.py -> explore/out/bands/
User asked for bands_duo with thinner bands + different colours. 56-100 bands (was 30), rendered at 2x then
area-downsampled (anti-aliased). GitHub: gh_bands_mono, gh_bands_accent. Pairs: sage_thin, coral_navy, mint_plum,
butter_brick, ice_ink, op_art (100 bands, b/w). Cycles: sunset_cycle (4), ocean_cycle (3), spectral (6).
Signal-coloured: dino_bands, photo_bands, neon_fill. bg_banded = background banded too, low contrast.
Run on lab2 + lab1.

## Finalists (user picks)
1. bands: lab1 muted a_canvas_brick_lines (finalists/01_bands_muted_canvas_brick_lines_lab1.png);
   replaced butter_brick_b (moved to finalists/archive/).
2. moire: lab1 sunset, round 4 (finalists/02_moire_sunset_lab1.png).
3. moire: lab1 gh_mono, round 4 (finalists/03_moire_gh_mono_lab1.png).
Comparison with 40px/96px circle previews: finalists/sheet.png.

## Moire round 4 (2026-11-27): explore/moire4.py -> explore/out/moire4/  (lab1 + lab2, GitHub dark)
Colour: gh_mono, gh_accent, butter_brick (matches band finalist), coral, sunset.
Structures: radial (rings), rgb (3 gratings 0/60/120 deg per channel), dots (union of two halftone screens, one
shifted by depth + rotated 3 deg -> rosettes), woven (h + v moire), engraved (line duty from photo darkness),
fringes (mostly beat pattern, smooth), dino (Lab: L from moire x photo light, colour from DINO).

## Splats (in progress, 2026-11-27): explore/splats/ (Sonnet agent) -> explore/out/splats/
DIY depth->3DGS PLY + Spark viewer + headless screenshots; effects none/dissolve/voxel/strokes at yaw 0/20/35.
Next: fal TripoSplat ($0.05, MIT, needs bg removed) + maybe fal sam-3/3d-objects; needs FAL_KEY in .env (gitignored).

## fal 3D round (2026-11-27): explore/out/fal/<stem>/<model>/  (sheets: out/fal/sheet_<stem>.png)
TripoSplat is gone from fal (404, not in catalog). Ran via explore/fal_run.py (inputs: square crop + RGBA cutout + binary mask).
- trellis2 ($0.30): best likeness + sculpted fine surface detail. Weaker on lab2 (noisier source).
- hunyuan 3.1 pro ($0.375): cleanest, best texture; face more idealised (blank sculpted eyes).
- sam3d objects ($0.02): splat + mesh; mesh is mannequin-like. Splat still to view in Spark.
- idol ($0.10): splat .ply + point-cloud GLB (empty in Workbench); view in Spark.
- moge3 ($0.015/MP): whole-scene metric mesh in camera space; for camera-move shots / better DIY splats, not busts.
- relief ($0.80): carved tablet; kept background objects (ignores cutout alpha). Coin-like -> low priority.
Blender pipeline: blender/render_glb.py (Workbench tex/clay/matcap + Eevee normal/depth passes saved as .npy),
render_to_signals.py turns a rendered view into a signals folder, so every 2D effect runs on a NEW viewpoint.
First result (out/views/sheet_trellis_head_lab1.png): moire gh_mono / fringes on the trellis bust at +30 deg look strong;
bands get chaotic on a full 3D surface (bullseyes at the nearest point).
User feedback (2026-11-27): does NOT like any of the 3D results (fal meshes in Blender, effects on 3D viewpoints).
3D route parked. Tools stay in the repo (fal_run.py, blender/render_glb.py, render_to_signals.py, view_fx.py) but no
further 3D exploration unless asked. DIY 2.5D splat looks (strokes, dissolve) not yet judged separately.

## Moire round 5 (2026-11-27): fal 2D maps as the moire phase source (lab1 + lab2)
fal: PATINA (normal/height/basecolor), Iris-Z (float log depth, 5-member ensemble), Marigold V2 (normals). ~$0.25 total.
explore/fal_signals.py builds signals_fal/<stem>__<variant> (depth source x detail-normal source; PNG normals are axis-aligned
to Marigold v1 by per-axis correlation). Comparisons: out/moire_fal/<stem>.png (6 variants x 6 looks), <stem>_zoom.png (face crops, kd sweep).
Findings:
- Swapping only the detail normals at kd 0.12 changes almost nothing (depth term ~11 cycles dominates).
- PATINA normals tolerate kd 0.5: eyes, nose, mouth, folds become legible without the hair noise Marigold v1 gave at that strength.
  kd 1.0 = busy. Marigold V2 normals similar but coarser.
- Iris-Z depth: flatter, lighter face in fringes; different contour layout. PATINA height as depth: too chaotic.
Result: out/moire5/<stem>_moire5.png = all 12 round-4 looks with PATINA normals kd 0.5 (explore/moire5.py).

## Bands + PATINA (2026-11-27): explore/bands_patina.py -> out/bands_patina/<stem>.png, <stem>_zoom.png
Band field V = eq*n + kd*detail + 0.5, detail = high-passed integrated PATINA normals (same as moire round 5); form shading
and background scene lines also use PATINA normals. Looks: butter_brick_b (finalist), coral_navy_b, sunset_cycle_b.
- kd 0.3: band edges start bending around eyes/mouth. kd 0.6: nose, mouth, eye sockets traced (clearest on lab2,
  subtler on lab1). kd 1.0: jagged. form 0.3 (was 0.12) adds volume (one side of the face darker).
Candidate upgrade for finalist 1: butter_brick_b, PATINA kd 0.6, form 0.3
(out/bands_patina/lab1/butter_brick_b__da_patinaN_kd0.6_form0.3.png).

User feedback (2026-11-27): no PATINA versions (neither moire round 5 nor bands+PATINA). Finalists use the original
signals (Depth Anything V2 + Marigold v1). Added moire sunset + gh_mono (round 4, lab1) to finalists.

## Muted bands (2026-11-27): explore/bands_muted.py -> out/bands_muted/lab1.png
User asked for butter_brick_b less bright/flashy, background closer to the subject's colour scheme. Original signals.
Muted palette (butter ~#d2ba86, brick ~#94503f, warm near-black ~#18130f instead of GitHub canvas), background in the same family:
a canvas + brick lines, b warm ground + brick lines, c softer + butter lines, d lines graded brick->butter,
e faint background bands + brick lines, f dusty (lowest saturation, form 0.18), g background = subject's 3 bands darkened (echo).

## WINNER (2026-11-27): moire sunset (round 4, original signals)
User picked finalist 2 (finalists/02_moire_sunset_lab1.png). Applied to all 7 test photos: explore/winner.py ->
explore/out/winner/<stem>.png + sheet.png. Holds up on every photo. Tight close-ups fill the frame and get
brighter, more contrasty fringes. lab4 sits low/off-centre (face low in the frame).
- Avatar chosen: #3 lab1 moire sunset -> finalists/avatar_moire_sunset_lab1.png (2026-11-27)
