# 01 - Gaussian splats from one portrait + creative splat post-processing

Researched 2026-11-27. "(V)" = verified on a fetched page or search result; "(U)" = unverified / from memory.

## Key framing
A "splat" is just a table of N rows: position, scale (3), rotation (quat), colour, opacity. Every creative trick below is a function over that table (per-splat transform), followed by a normal render. That maps perfectly onto the project's "extract -> transform -> render" node architecture: **the splat table is a first-class signal type**, and each effect is a node.

## Tooling

| Name | What it does | Where | Licence | Link | Verdict |
|---|---|---|---|---|---|
| Apple SHARP (ml-sharp) | Single photo -> 3D Gaussians, one feed-forward pass, <1 s on GPU, metric scale, .ply out (V) | Local (CPU/MPS/CUDA), Replicate `kfarr/sharp-ml` (~18 s on T4) (V), browser via ONNX WebGPU community ports (V) | Code and weights separate; weights `apple-amlr`, reported **research-use only** (V via HF card + HN thread). Read LICENSE_MODEL before shipping | https://github.com/apple/ml-sharp , https://huggingface.co/apple/Sharp | Best quality-per-effort for "nearby views", but licence blocks a clean open-source app default. Great for the local profile-pic exploration. Not on fal (V: no endpoint found) |
| SHARP ONNX/WebGPU ports | Community ONNX exports run SHARP in-browser | Browser (WebGPU) | Inherits Apple weights licence | https://huggingface.co/sm079/sharp-onnx-webgpu , https://huggingface.co/needle-tools/Sharp-webgpu | Weights ~1.2 GB (fp16) to 2.5 GB; HN author says Conv3D/WebGPU needed patching. Fragile; demo-only (V, not run by me) |
| TripoSplat (Tripo/VAST) | Single image of an *object/foreground subject* -> up to 262,144 Gaussians, .ply/.splat (V) | fal: `tripo3d/triposplat`, $0.05/gen (V); also browser WebGPU alpha port (6.5 GB, only tested on M3 Max 128 GB, so not viable) (V) | MIT code and weights (V, HF card) | https://fal.ai/models/tripo3d/triposplat , https://huggingface.co/Yosun/TripoSplat-WebGPU/ | Best OSS-licensed hosted route and fits the "optional fal key" plan. Needs background removed. Face quality unverified: test. Object-centric, may give a full head incl. back |
| fal `speridlabs/idol` | Single object image -> splat, $0.10 (V) | fal | unknown | https://fal.ai/models/speridlabs/idol/llms.txt | Object-oriented; low priority |
| fal `sam-3/3d-objects` | SAM 3D Objects: splat (.ply) + GLB (V) | fal | unknown | https://fal.ai/models/fal-ai/sam-3/3d-objects | Worth a test on a segmented head |
| FaceLift (ICCV 2025) | Single face -> multiview diffusion -> GS-LRM -> full 360 Gaussian head; trained on synthetic Blender heads (V) | Local GPU (CUDA, heavy) | Code Apache-2.0; weights Adobe Research License (non-commercial-ish, V partially) | https://github.com/weijielyu/FaceLift , https://huggingface.co/wlyu/OpenFaceLift | Best *head-specific* result with a real back of head. Heavy, licence-restricted: local exploration only |
| FastAvatar, SEGA, Omega-Avatar, Splat-Portrait | Research one-shot head-avatar methods (V: exist, 2025-Feb 2026) | Research code | not checked | https://arxiv.org/abs/2508.18389 , https://arxiv.org/abs/2504.14373 , https://arxiv.org/abs/2602.11693 , https://arxiv.org/abs/2601.18633 | Mostly FLAME/driving-oriented; overkill for a still avatar. Skip |
| DIY 2.5D splat cloud | Depth map (Depth Anything / MoGe / Depth Pro, licences unchecked) + image -> one Gaussian per pixel/superpixel | Browser or Python, ~100 lines | n/a (depth model licence varies, check: Depth Anything V2 Small is Apache-2.0 (U)) | Flash3D does this idea with learned extra layers: https://arxiv.org/abs/2406.04343 | **Highest control, zero licence risk, works fine with fal-free in-browser depth.** Good to ~15-25 deg off axis, then holes/stretch (see risks) |
| **Spark** (World Labs) | three.js splat renderer. Dyno GPU shader graph = per-splat read/modify/write; chainable modifiers; SplatEdit with SDF shapes; procedural splats (create splats in JS, `anisoScale` etc.); LoD streaming; PLY/SPZ/SPLAT/KSPLAT/SOG (V) | Browser, WebGL2 (targets 98%+ devices; no WebGPU mentioned) (V) | MIT (V) | https://github.com/sparkjsdev/spark , https://sparkjs.dev/docs/new-features-2.0/ | **Top pick renderer.** Per-splat transform is its headline feature; built for exactly this. Reveal/transition effects already exist as dyno examples (spark-reveal.gradeeterna.com, Spark 0.1.9) (V via search) |
| Native three.js `GaussianSplat` (TSL) | Core three.js splat renderer on WebGPU/WebGL, SH1-3, GPU sort; SPZ v3/4, PLY, SPLAT, KSPLAT, glTF (V) | Browser; in `dev` branch at time of forum post (V) | MIT (three.js) | https://discourse.threejs.org/t/native-gaussian-splatting-in-three-js-for-webgpu-renderer/93509 | Future-friendly, TSL is hackable, but per-splat editing docs absent (V). Watch, don't depend |
| PlayCanvas engine gsplat + SuperSplat 3 | Engine: unified gsplat, WebGL2 + WebGPU, override `gsplatModifyVS` chunk (GLSL or WGSL) to alter position/size/colour; SuperSplat 3.0 editor is WebGPU-only (V) | Browser | MIT (hosted superspl.at services not OSS) (V) | https://developer.playcanvas.com/user-manual/gaussian-splatting/building/custom-shaders/ | Strong alternative. Shader override is scene-wide (one custom shader for all splats). Use if you want a non-three.js engine; else Spark. SuperSplat is a good manual cleanup tool (crop floaters) |
| gsplat.js (huggingface), antimatter15/splat | Lightweight web splat viewers | Browser | MIT (U) | https://github.com/huggingface/gsplat.js (U) | Not re-verified; older, less hackable than Spark. Skip |
| Visionary / WebSplatter | WebGPU + ONNX splat platform / WebGPU splat research | Browser | not checked | https://arxiv.org/abs/2512.08478 , https://arxiv.org/abs/2602.03207 | Interesting only if we need compute-shader splat rendering. Skip for v1 |
| Replicate `kfarr/sharp-ml` | Hosted SHARP | hosted | Apple weights licence applies | https://replicate.com/kfarr/sharp-ml | Fine for personal exploration |

**Practical conclusion on getting splats:** For the user's one personal avatar, run SHARP locally on Mac (MPS) *and* try TripoSplat on fal and FaceLift if a CUDA box is available; compare. For the open-source app, ship the **DIY depth->splat generator** as the default (no licence or download problems) with TripoSplat via the user's fal key as the optional "real 3D" upgrade; SHARP as optional local import ("drop in a .ply").

## Technique cards

Format: Name | look | pipeline | inputs | route | effort | novelty | 40px.

### 1. Gradient-flow brush strokes ("splats as paint")
- **Look:** Face rebuilt from thousands of tilted, elongated oil-paint dabs that follow the contours of cheeks, hair, jawline; warm sunset colours become chunky impasto.
- **Pipeline:** photo -> structure tensor / edge-tangent field (or depth-normal) -> one splat per sample point, long axis aligned to the local tangent, scale ~ 1/detail, size jittered by noise -> colour sampled from photo -> render near-orthographic.
- **Inputs:** image (+ optional depth/normals, mask). 
- **Route:** Generate splats in JS (Spark procedural splats), or per-splat dyno in shader if starting from a per-pixel cloud. Pure browser.
- **Effort:** M. **Novelty:** 3 (painterly is known; doing it as native splats you can then orbit/explode is the fresh bit). **40px:** 3 (need bold, large strokes + contrast boost, fine detail dies).
- **Refs:** Flow-guided stylised GS "Thinking Like Van Gogh" https://arxiv.org/abs/2601.10075 (code github.com/zhendong-zdw/TLVG-GS) (V); BrushGaussian https://mdpi.com/2076-3417/15/12/6881 (V); G-Style https://arxiv.org/abs/2408.15695 (V). Those papers optimise offline; our version is the cheap procedural analogue.

### 2. Confetti / voxel quantisation
- **Look:** Portrait as a mosaic of chunky coloured cubes/discs at a few depth layers, like a 3D pixel-art bust.
- **Pipeline:** snap splat centres to a grid (floor(p/cell)*cell), average colour per cell, set isotropic scale = cell, opacity 1; optionally round shape via low-poly disc.
- **Inputs:** any splat cloud (DIY depth cloud is enough).
- **Route:** Spark dyno modifier (pure per-splat math: floor, scale, colour posterise). Browser shader.
- **Effort:** S. **Novelty:** 2. **40px:** 5 (bold blocks survive downsampling; effectively a smart pixel-art avatar).
- **Refs:** none specific; technique is standard shader maths. Spark Dyno docs https://sparkjs.dev/docs/ (V site exists).

### 3. Noise-field explosion / dissolve (freeze-frame disintegration)
- **Look:** Face intact on the left, peeling into drifting sunset-coloured particles to the right, like the Thanos snap.
- **Pipeline:** curl/simplex noise at splat position -> displacement scaled by a threshold mask (SDF plane or radial); shrink and fade splat near the threshold; emissive glow band on edge.
- **Inputs:** splat cloud; optional face mask to keep eyes intact.
- **Route:** Spark dyno + SplatEdit SDF shapes; reveal examples already exist (Spark PR #69 and gradeeterna example, V). Browser shader.
- **Effort:** S-M. **Novelty:** 3 (common in splat demos, still striking). **40px:** 3 (needs a strong readable face half + particle half; keep the eyes in the intact zone).
- **Refs:** https://github.com/sparkjsdev/spark/pull/69 ; https://sparkjs.dev/docs/splat-editing/ (V); Codrops dissolve (non-splat reference) https://tympanus.net/codrops/2025/02/17/implementing-a-dissolve-effect-with-shaders-and-particles-in-three-js/ (V).

### 4. Extreme-angle parallax / "depth-slab" sculpture
- **Look:** Head turned 40-60 deg, depth exaggerated so the face is a stack of floating translucent layers; silhouette gains a dramatic profile.
- **Pipeline:** depth cloud -> depth remap (gamma/exaggerate, quantise into N slabs) -> camera at fixed oblique angle; edges that stretch fade out via opacity from depth-gradient magnitude.
- **Inputs:** depth + mask.
- **Route:** Spark dyno (opacity from depth discontinuity) + camera setup. Browser.
- **Effort:** S. **Novelty:** 3. **40px:** 4 (silhouette change is the biggest legible-at-small-size lever).
- **Refs:** Flash3D idea of occlusion-aware layers https://arxiv.org/abs/2406.04343 (V); SHARP "nearby views" limit https://huggingface.co/apple/Sharp (V).

### 5. Depth-band palette (sunset strata)
- **Look:** Background splats go indigo, mid-ground magenta, face stays gold: depth acts as a gradient map.
- **Pipeline:** luminance/depth -> LUT lookup per depth band -> blend with original colour; optional posterise.
- **Inputs:** depth map.
- **Route:** per-splat colour remap in dyno (or a texture LUT uniform). Trivial in a shader; can also be done 2D, but doing it per splat makes it survive camera moves.
- **Effort:** S. **Novelty:** 2. **40px:** 5 (colour separation of subject/background is exactly what a tiny avatar needs).

### 6. Splat glyphs (every splat is a letter, tile, star or shape)
- **Look:** Face built from tiny code snippets / hex digits / stars; at 40px reads as a textured face, at full size you can read the glyphs.
- **Pipeline:** splats become camera-facing quads textured with an atlas glyph picked by luminance; Gaussian falloff replaced by glyph alpha.
- **Inputs:** splat cloud + glyph atlas.
- **Route:** Standard Gaussian renderers can't swap kernel shape; needs either Spark's custom fragment shader hook (docs say vertex+fragment editable (V)) or a plain three.js `InstancedMesh`/points renderer fed with the splat table. **Fallback: skip splat renderer, use instanced sprites.** Browser.
- **Effort:** M. **Novelty:** 4 (GitHub-on-brand: face made of code). **40px:** 2-3 (glyphs vanish; relies on luminance dithering).
- **Refs:** custom shader hooks https://sparkjs.dev/docs/new-features-2.0/ (V).

### 7. Anisotropic "hair of light" streaks (scale-stretch)
- **Look:** Splats stretched 10-30x along view-dependent or depth direction: face as glowing speed-lines / light painting, volumetric god-rays from the sunset.
- **Pipeline:** scale.x *= k(depth or luminance), orient along a chosen vector field (radial from the sun, or normal); additive blend.
- **Inputs:** splat cloud, optional light direction.
- **Route:** Spark dyno (scale/rotation write). Browser.
- **Effort:** S. **Novelty:** 4. **40px:** 3 (works if the face is bright against dark).
- **Refs:** Spark procedural splats `anisoScale` https://sparkjs.dev/docs/procedural-splats/ (V).

### 8. Orbiting tilt-shift / splat depth-of-field
- **Look:** Miniature-model feel: eyes razor sharp, ears and hair dissolving into big soft blobs, bokeh discs in the sunset background.
- **Pipeline:** focal distance uniform -> scale *= 1 + blur*|z - focus|, opacity *= 1/(that)^2 to conserve energy.
- **Inputs:** depth/splat cloud.
- **Route:** Spark dyno. Browser. Cheap because Gaussians are natively blurry kernels, so DoF is just a scale remap.
- **Effort:** S. **Novelty:** 3. **40px:** 4 (draws the eye to the face; soft background = clean circle crop).

### 9. Splat style: halftone / stipple discs
- **Look:** Newsprint portrait where each dot is a floating disc whose radius encodes brightness; tilting the head shows a lenticular-like parallax in the dots.
- **Pipeline:** sample grid -> one round splat per cell, radius from luminance, colour from a 2-3 colour palette; depth from depth map.
- **Inputs:** image + depth.
- **Route:** Procedural splats in Spark JS; no dyno needed. Browser.
- **Effort:** S. **Novelty:** 3 (3D halftone is fresh; 2D halftone is common). **40px:** 4 (high contrast, bold).

### 10. Sunburst/sun-direction relighting via splat normals
- **Look:** Fake rim-light from the sun; splat colour boosted when its normal faces the sun, stylised toon bands.
- **Pipeline:** estimate splat normal (shortest axis of the Gaussian, or from depth gradient) -> dot with light dir -> toon-step -> colour mix.
- **Inputs:** splat cloud with covariance (SHARP/TripoSplat) or depth-derived normals.
- **Route:** Spark dyno reads quaternion/scale. Browser.
- **Effort:** M. **Novelty:** 3. **40px:** 4 (rim lighting boosts silhouette).
- **Refs:** Spark packed-splat read https://sparkjs.dev/docs/packed-splats/ (V).

### 11. Splat time-smear / orbit-trail stills
- **Look:** Multiple copies of the head at successive orbit angles blended: a long-exposure "head turn" ghost fan.
- **Pipeline:** duplicate splat set K times with rotation about vertical axis by i*delta, opacity 1/K, colour tint by i.
- **Inputs:** splat cloud (needs plausible 3D out to the orbit range, so best with a FaceLift/TripoSplat head, poor with 2.5D).
- **Route:** Spark: multiple SplatMesh instances or a dyno that loops. Browser.
- **Effort:** S-M. **Novelty:** 4. **40px:** 2-3 (fan shape reads, detail muddy).

### 12. Splat-mosaic mask-swap (subject splats vs sky splats)
- **Look:** Subject as crisp photoreal splats; background as giant painterly blobs or noise-driven stars, giving a clean circular badge with a strong figure/ground split.
- **Pipeline:** segmentation mask -> split cloud; apply different node chains per half (e.g. #1 on bg, identity on subject) -> merge.
- **Inputs:** mask (browser: MediaPipe / SAM / RMBG-type ONNX).
- **Route:** per-splat attribute `mask` into dyno; or two SplatMeshes. Browser.
- **Effort:** S once mask exists. **Novelty:** 3. **40px:** 5.
- **Note:** this is the best demo of the node-graph idea: splat table + mask signal -> branch -> merge.

### 13. Hand-crafted "sculpted" bust from stochastic Gaussians (Blender bake)
- **Look:** Flat-shaded, gilded or glass-like bust with thousands of tiny splats in a Blender render with studio lighting and DoF.
- **Pipeline:** export modified .ply -> Blender Gaussian-splat import add-on (U, existence of add-ons unverified) or convert to mesh/point cloud with geometry nodes -> render.
- **Route:** Python + Blender (local only).
- **Effort:** M-L. **Novelty:** 2-3. **40px:** 4. Useful for the one-off hero avatar, not for the app.

### 14. Learned stylisation (G-Style / flow-guided style transfer on splats)
- **Look:** True Van Gogh swirl-style 3D scene.
- **Pipeline:** needs training-time optimisation of the splat colours/shapes with a style loss (minutes on a GPU).
- **Route:** Python/GPU offline; not a browser shader.
- **Effort:** L. **Novelty:** 3 (papers exist). **40px:** 3. **Verdict:** skip; card 1 gets 80% of the look procedurally.
- **Refs:** https://arxiv.org/abs/2408.15695 , https://arxiv.org/abs/2601.10075 (V).

## Implementable-as-shader summary
All of 2, 3, 4, 5, 7, 8, 10 are pure per-splat dyno modifiers (Spark; or PlayCanvas `gsplatModifyVS` chunk (V)). 1 and 9 are procedural splat generators (JS side, no custom shader). 6 needs a custom fragment kernel or an instanced-sprite fallback. 11 is a duplication node. 13/14 are offline.

## Top 3 picks for a focused v1

1. **Depth-slab sculpture + noise dissolve (cards 4 + 3) on the DIY depth->splat cloud, rendered in Spark.** Why: no heavy model or licence issue (depth map only), strongest wow in a still (oblique silhouette with half the face turning to particles), and the whole thing is two dyno nodes. Silhouette change is the best 40px lever. Frame the head crop so stretch artefacts sit off the face.
2. **Segmentation split: crisp subject, stylised background (card 12) combined with depth-band sunset palette (card 5).** Why: highest "reads at 40px" score of anything here (5 and 5), trivially cheap, and it is the clearest showcase of composable nodes (mask signal -> branch -> merge). Could also pair with halftone discs (card 9) for the background.
3. **Gradient-flow brush strokes (card 1) as a *generator node*.** Why: most novel *look* that still reads (bold impasto strokes at large size, strong colour blocks at 40px) and demonstrates "splats as a medium" rather than "splats as a 3D scan". It also needs no 3D model: image + structure tensor in, splat table out. Start with a coarse stroke size tuned for the 40px case.

Runner-up: voxel/confetti quantise (card 2), 30 min of work, and it gets 5/5 at 40px; consider it the "free" fourth.

Renderer recommendation: **Spark** (MIT, three.js, per-splat dyno, SDF edit, WebGL2 for the widest device support). Keep the three.js native `GaussianSplat` and PlayCanvas as swap-ins behind a thin "splat table -> renderer" interface.

## Risks / unknowns

- **Single-image splat quality on faces is the biggest risk.** Apple's own scope is "nearby views" (V); Stanford Starling commentary says faces look squashed from the side and degrade away from the input view (V); SHARP does not hallucinate unseen regions (V). I found no face-specific benchmark for SHARP or TripoSplat. TripoSplat is object-centric and the HF card says nothing about faces (V). FaceLift is the only one designed for heads but is CUDA-heavy and licence-restricted. **Mitigation:** keep camera within ~20-30 deg, design effects (dissolve, strokes, quantise) so artefacts become part of the look, and run a 30-minute bake-off (SHARP local, TripoSplat via fal, DIY depth) on the actual portrait before committing.
- **Licences:** SHARP weights reported research-only (apple-amlr; confirm LICENSE_MODEL) so cannot be the default in an open-source app; FaceLift weights under Adobe Research License. Safe set: Spark (MIT), TripoSplat (MIT), PlayCanvas (MIT), three.js (MIT). Depth-model licences not verified here (another researcher covers depth).
- **Browser model weight:** SHARP ONNX ports are 1.2-2.5 GB; TripoSplat WebGPU port is 6.5 GB and only tested on a 128 GB M3 Max (V). Not viable for a GitHub Pages app. In-browser generation should be the lightweight depth route; real single-image-to-3D should be hosted (fal) or imported .ply.
- **fal coverage:** no SHARP endpoint found (V); TripoSplat ($0.05), idol ($0.10), SAM 3D Objects exist (V). Prices/availability change fast; recheck before building. A `fal-ai/lyra-2/splat` endpoint surfaced in search (https://fal.ai/models/fal-ai/lyra-2/splat/api) but I did not open it (U).
- **Spark specifics:** WebGL2 only per README (V), fixed per-frame splat budget (500K-2.5M by device, V). A 1-splat-per-pixel cloud from a 512x512 crop is 262K, fine. Dyno requires its helper functions not JS operators (V); learning curve moderate. Version string discrepancy (2.0 blog April 2026 vs 2.1.0 package) means confirm API names against current docs.
- **Non-Gaussian kernels (glyph card 6)** are not natively supported by splat renderers; likely need the sprite fallback.
- **Not verified by me:** artist-level splat creative work beyond gradeeterna (reveal demo, secondhand), Blender splat add-ons, gsplat.js/antimatter15 current state, Depth Anything / MoGe licences, the quality of Spark's custom fragment shader hook in practice.
- **Offline-trained NPR splat papers** (G-Style, flow-guided, BrushGaussian) need GPU optimisation and multi-view input; they do not transfer to a one-photo browser pipeline directly. We borrow the idea (orient strokes along flow), not the code.

## Source list
- SHARP: https://github.com/apple/ml-sharp , https://huggingface.co/apple/Sharp , https://arxiv.org/abs/2512.10685 , https://starling.stanford.edu/news-and-events/apple-sharp-single-image-to-3d-goes-mainstream/ , https://heise.de/-11141396 , https://replicate.com/kfarr/sharp-ml , https://huggingface.co/sm079/sharp-onnx-webgpu
- TripoSplat: https://fal.ai/models/tripo3d/triposplat , https://huggingface.co/Yosun/TripoSplat-WebGPU/
- Heads: https://github.com/weijielyu/FaceLift , https://arxiv.org/abs/2412.17812 , https://arxiv.org/abs/2508.18389 , https://arxiv.org/abs/2504.14373 , https://arxiv.org/abs/2602.11693 , https://arxiv.org/abs/2601.18633
- Renderers: https://github.com/sparkjsdev/spark , https://sparkjs.dev/docs/new-features-2.0/ , https://sparkjs.dev/docs/splat-editing/ , https://sparkjs.dev/docs/procedural-splats/ , https://discourse.threejs.org/t/native-gaussian-splatting-in-three-js-for-webgpu-renderer/93509 , https://developer.playcanvas.com/user-manual/gaussian-splatting/building/custom-shaders/ , https://blog.playcanvas.com/new-in-supersplat-editor-3-0-rebuilt-on-webgpu
- NPR: https://arxiv.org/abs/2601.10075 , https://arxiv.org/abs/2408.15695 , https://mdpi.com/2076-3417/15/12/6881 , https://arxiv.org/abs/2406.04343
