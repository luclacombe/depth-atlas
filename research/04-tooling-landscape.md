# 04 - Tooling landscape: signal extraction and AI layer (2026-11-27)

Legend: [V] verified from a fetched page/search this session. [U] unverified (from memory or a single secondary source). Quality-on-portrait notes are mostly prior knowledge of the models, not benchmarks run here: treat as [U] until tested on the user's photo.

## 1. Monocular depth

| Name | Portrait quality [U] | Size | Speed | Browser / Python / fal | Licence | Verdict |
|---|---|---|---|---|---|---|
| Depth Anything V2 Small | Good, soft hair edges, relative depth | ~25M params | Real-time on WebGPU | Browser: `onnx-community/depth-anything-v2-small` (transformers.js `depth-estimation`, has q-variants) [V]; Xenova demos `webgpu-realtime-depth-estimation`, `webgpu-depth-anything` [V]. Python: HF transformers, MPS fine | Apache-2.0 [V] | Best browser default (licence clean) |
| Depth Anything V2 Base/Large | Better detail than Small | 97M / 335M | Large is slow in-browser | `onnx-community/depth-anything-v2-base`, `-large` [V] | **CC-BY-NC-4.0** [V] (Base card confirmed; Large per DA-V2 README) | Local exploration only; not shippable in an open app that wants commercial reuse |
| Depth Anything 3 (DA3), Nov 2025 | Newer, sharper than V2 on average [U] | Small 0.08B, Base 0.12B, Large 0.35B, Giant 1.15B | Small/Base light | Python: official repo `ByteDance-Seed/Depth-Anything-3` [V]. Browser: community ONNX only (`Jens-Duttke/Depth-Anything-3-MONO-ONNX`, `SpatialHub/depth-anything-3-onnx`, `en970/depth-anything-v3-small-onnx`) [V exist, quality/WebGPU compat not tested]. fal: none found | **Per checkpoint** [V from repo README]: Small, Base, Metric-Large, Mono-Large = Apache-2.0; Large, Giant, Nested = CC BY-NC 4.0. `-1.1` retrains fix a training bug; older checkpoints deprecated | DA3-Mono-Large (Apache) is the best open-licence depth for Python; DA3-Small/Base for browser experiments. Not in transformers.js mainline as far as I found |
| Apple Depth Pro | Excellent edges and metric scale, sharp hair [U] | ~1.9GB | ~0.3s on V100; slow on MPS | Browser: `onnx-community/DepthPro-ONNX` exists [V listed], too big for casual use. Python: `apple/ml-depth-pro` | Apple research licence, non-commercial [U; SHARP weights confirmed apple-amlr research-only, Depth Pro likely same] | Local only |
| Marigold (depth, v1-1) | Very detailed, diffusion, slow | ~1-2GB (SD2 based) | seconds per image, 1-4 steps with DDIM | Python via diffusers (`MarigoldDepthPipeline`) [V]; fal `fal-ai/imageutils/marigold-depth` [V], `fal-ai/marigold-v2` (Qwen-Image-Edit based) [V] | Mixed: code Apache-2.0, v1-1 weights OpenRAIL++-M [V for normals card; assume same for depth, U] | Good "high quality" local option; fal fallback |
| MoGe / MoGe-2 | Depth + normals + mask + intrinsics in one pass, good geometry [U] | ~0.3B | Fast | fal `microsoft/moge-2` (depth, normal, mask, GLB, PLY) [V]; Python `microsoft/MoGe` | MIT code [U] | Interesting: one call gives depth+normals+mesh |
| Lotus | Diffusion-ish one-step depth+normals [U] | SD-based | Fast | Python only [U] | Apache-2.0 [U] | Optional |
| fal depth utilities | Variable | n/a | n/a | `fal-ai/image-preprocessors/depth-anything/v2`, `fal-ai/image-preprocessors/midas` (depth + normal), `fal-ai/iris-z` ($0.01/unit) [V] | Service | Cheap fallbacks |

## 2. Surface normals

| Name | Portrait quality [U] | Size | Speed | Where | Licence | Verdict |
|---|---|---|---|---|---|---|
| Depth-gradient normals (free) | Fine on smooth skin; noisy at hair, shows depth-model quantisation banding; needs smoothing (bilateral/guided filter) and a depth scale/strength | 0 | instant (GPU shader) | Browser + Python | n/a | Default in the app; good enough for relighting/matcap/shading |
| Marigold Normals v1-1 | Sharp, plausible | ~1-2GB | seconds | Python diffusers `MarigoldNormalsPipeline`, `prs-eth/marigold-normals-v1-1` [V] | OpenRAIL++-M on v1-1 card [V], repo says Apache-2.0 [V] (conflict: read the card) | Best local-quality normals with diffusers |
| DSINE | Strong generalisation, per-pixel rays | ~100M+ | fast | Python, no browser build found | MIT [U] | Good Python option, check licence |
| StableNormal | Sharp, low variance; heavy | multi-GB | slow | Python; HF `Stable-X` [V exists] | licence not found [U] | Optional |
| Sapiens normals (Meta) | Human-specialised: best on faces/hair [U] | 0.3B-2B | slow on MPS | Python | CC BY-NC [U] | Local exploration only |
| MoGe-2 normals / MiDaS preprocessor | OK | | | fal `microsoft/moge-2`, `fal-ai/image-preprocessors/midas` [V] | | cheap cloud fallback |

## 3. Matting / background removal

| Name | Quality | Size | Browser / fal | Licence | Verdict |
|---|---|---|---|---|---|
| BiRefNet (lite) | Excellent hair edges | ONNX 224MB fp32, 115MB fp16 [V] | `onnx-community/BiRefNet_lite-ONNX`, transformers.js [V]. **Stock export reported broken on WebGPU** (bad_alloc / CPU fallback; ORT issue 21968) [V from community reports, not reproduced]; community fixed re-exports `jiabins0303/birefnet-lite-1024-webgpu`, `runes/birefnet-lite-webgpu` [exist, unverified]. fal `fal-ai/birefnet/v2` [V], price not found | MIT [V] | Best quality that is open-licence. Use fp16, test WASM fallback |
| RMBG-2.0 (Bria) | Excellent (BiRefNet fine-tune) | ~same as BiRefNet | fal `fal-ai/bria/background/remove` $0.018/img [V] | **Non-commercial CC BY-NC 4.0 / Bria licence** [V]; commercial needs Bria agreement | Do not bundle in an open app; fal call is fine (their service) |
| MODNet | Good on portraits, soft alpha, weaker on hair than BiRefNet | 26MB fp32, 13MB fp16, 6.6MB q8 [V] | `Xenova/modnet`, `onnx-community/modnet-webnn` [V] | Apache-2.0 [V] | Best light/fast browser default and fallback |
| MediaPipe Image Segmenter (selfie / multiclass) | Fast, coarse edges | few MB [U] | `@mediapipe/tasks-vision` | Apache-2.0 [U] | Live preview / mobile fallback; multiclass gives hair/skin/clothes/face labels |
| `fal-ai/imageutils/rembg`, `fal-ai/ben/v2/image` | OK | | fal [V] | | extra fallbacks |

## 4. Face / body parsing and landmarks

| Name | What | Size | Where | Licence | Verdict |
|---|---|---|---|---|---|
| MediaPipe Face Landmarker | 478 landmarks, 52 blendshapes, face transform matrix [V] | ~4MB model [U] | `@mediapipe/tasks-vision`, WASM+WebGPU/GL delegate; Python mediapipe too | Apache-2.0 [U] | Primary face signal. Blendshape L/R refer to the subject, flipping a mirrored image inverts them [V] |
| Face parsing SegFormer (jonathandinu/face-parsing, `Xenova/face-parsing`) | CelebAMask-HQ 19 classes: hair, skin, lips, eyes, neck, cloth... [V] | 340MB fp32 / 172MB fp16 / **89MB q8** [V] | transformers.js `image-segmentation` [V] | Card says non-commercial research/education [V], CelebAMask-HQ data licence is the root cause | Usable but licence-tainted: ship as optional user-downloaded or use MediaPipe multiclass instead |
| MediaPipe multiclass selfie segmenter | hair/body-skin/face-skin/clothes/others (6 classes) [U] | ~16MB [U] | tasks-vision | Apache-2.0 [U] | Licence-clean substitute for hair/skin/clothes |
| Sapiens body-part seg | 28 classes | big | Python | NC [U] | local only |

## 5. Generative restyle on fal (optional last step; prices as of search, verify on fal)

| Endpoint | Purpose | Price | Notes |
|---|---|---|---|
| `fal-ai/flux-control-lora-depth` (and `/image-to-image`) | depth-conditioned FLUX dev | $0.04/MP (~$0.042 per 1MP) [V] | takes control image |
| `fal-ai/flux-control-lora-canny` | canny-conditioned | likely $0.04/MP [price U] | |
| `fal-ai/flux-kontext/dev` | instruction edit of the photo, keeps identity | $0.025/MP [V] | best for "restyle this portrait" |
| `fal-ai/flux-pro/kontext` | Kontext pro | $0.04/img [V] | `fal-ai/flux-pro/kontext/max` exists [V] |
| `fal-ai/trellis-2` | image to 3D mesh (GLB) | $0.25 (512), $0.30 (1024), $0.35 (1536) per gen [V] | |
| `fal-ai/hunyuan3d/v2` | image to 3D | $0.16 white, $0.48 textured; turbo $0.14 [V] | |
| `fal-ai/hunyuan-3d/v3.1/rapid/image-to-3d` | newer | $0.225, +$0.15 PBR [V]; `/pro` $0.375 [V] | `fal-ai/hunyuan3d-v3/image-to-3d` $0.225-0.45 [V] |
| `fal-ai/triposplat` | single image to Gaussian splat (.ply/.splat) | $0.05 [V] | object-oriented; portraits unverified |
| `speridlabs/idol` | single image splat | $0.10 [V] | |
| `fal-ai/sam-3/3d-objects` | splat + GLB | $0.02 [V] | |
| Apple SHARP (single image to splat, <1s on GPU) | | not on fal [V none found]; weights research-only (apple-amlr) [V]; 702M params; community ONNX is 2.6GB [V] | local only; Replicate has `kfarr/sharp-ml` |

fal key in a static site: visitor pastes own key, stored in localStorage; call fal client from browser (CORS works with fal.run/queue; confirm). Never embed the author's key. Fal has a pricing API (`/v1/models/pricing?endpoint_id=`) to show live cost in the UI [V].

## 6. Browser ML runtime realities

- transformers.js: `@huggingface/transformers`. v4 preview went to npm 2026-02-09 with rewritten WebGPU runtime built with the ORT team; v4.x releases followed (4.2.0 seen), but sources conflict on whether a bare `npm i` gives v3 or v4: pin the version explicitly [V conflict].
- WebGPU: Chrome/Edge desktop yes; Chrome Android 121+ (Android 12+, Qualcomm/ARM) [V]; Safari 26 (macOS/iOS/iPadOS) [V]; Firefox 141 Windows, 145 macOS ARM64, Linux/Android in progress as of Nov 2025 [V, no later data found]. No global percentage found; assume ~80-90% desktop, patchier mobile [U]. Always feature-detect `navigator.gpu` and fall back to WASM (q8) with a warning.
- Sizes: budget ~100MB first load; MODNet 7-26MB, DA-V2-Small ~25-100MB depending on dtype [U exact], BiRefNet-lite 115MB fp16, face-parsing q8 89MB. Lazy-load per node, show download progress.
- Caching: transformers.js caches model files in the browser Cache API by default (`env.useBrowserCache`) [U from docs memory, not confirmed this session]. GitHub Pages cannot host large weights well (1GB repo soft limit, 100MB file limit): load from HF Hub CDN directly (CORS enabled).
- Run inference in a Web Worker (keep UI responsive); render with WebGPU/WebGL2 separately. ORT WASM needs cross-origin isolation for threads (SharedArrayBuffer), which GitHub Pages cannot set via headers; use a coi-serviceworker shim or accept single thread [U].
- Mobile: iOS memory limits kill tabs above ~1-2GB; keep to small models, downscale input to 518-1024px.

## 7. Python exploration stack (Apple Silicon)

- Verified: PyPI `torch 2.15.0` (2026-10-28) ships `cp314` macOS arm64 wheels (`macosx_14_0_arm64`, also cp314t and even cp315), requires Python >=3.11 [V by querying PyPI JSON]. `torchvision 0.29.2` is a py3-none arm64 wheel. Local machine: arm64, Python 3.14.7. So 3.14 works; no need for an older Python. Still use `uv` with a pinned version for reproducibility: `uv venv --python 3.14 && uv pip install torch torchvision transformers diffusers accelerate opencv-python scikit-image numpy pillow onnxruntime mediapipe` [package-by-package cp314 availability for mediapipe, onnxruntime, opencv NOT verified: check each, mediapipe historically lags new Python versions; fall back to `uv python install 3.13`].
- Use `device="mps"`; set `PYTORCH_ENABLE_MPS_FALLBACK=1` for unsupported ops; fp16 on MPS is fine for DA models, diffusion (Marigold) prefers fp16 with care [U].
- Useful: `transformers` pipeline("depth-estimation") for DA V2; DA3 via its repo (`pip install` from git) [U install path]; `diffusers` Marigold pipelines; `rembg` or BiRefNet via transformers `AutoModelForImageSegmentation` (trust_remote_code); `fal-client`; `trimesh`, `open3d` optional; Blender `bpy` can import depth as displacement.
- Run Python reading untrusted weights/scripts with `-I` per local rules; HF `trust_remote_code` models execute repo code: pin revisions.

## Recommended base toolkit

| Signal | (a) Browser app | Fallback | (b) Local Python | Fallback |
|---|---|---|---|---|
| Depth | DA-V2-Small ONNX via transformers.js WebGPU (Apache) | WASM q8; fal `marigold-depth` | DA3-Mono-Large (Apache) or DA-V2-Large (NC, private use) | Depth Pro, Marigold |
| Normals | derived from depth gradient (smoothed) | fal `moge-2` | Marigold normals v1-1 (diffusers) | DSINE, Sapiens |
| Matte | BiRefNet-lite fp16 (MIT; verify WebGPU re-export) | MODNet (Apache, 7-26MB), MediaPipe segmenter | BiRefNet full | RMBG-2.0 (personal only) |
| Face | MediaPipe Face Landmarker (landmarks + blendshapes) | none needed | MediaPipe | |
| Parsing (hair/skin/clothes) | MediaPipe multiclass segmenter | SegFormer face-parsing q8 (NC, opt-in) | SegFormer face-parsing | Sapiens |
| Restyle | fal Kontext dev / flux depth control (user key) | | same | |
| 3D / splat | fal Trellis-2, TripoSplat (user key) | | SHARP locally (research-only) | |

## Gotchas
1. Licences vary per checkpoint: DA-V2 Small Apache but Base/Large NC; DA3 Small/Base/Mono/Metric Apache but Large/Giant NC; RMBG-2.0 NC; face-parsing SegFormer NC; Depth Pro/SHARP/Sapiens research-only. Record licence in each node's metadata; an open app only bundles clean ones. fal-hosted calls are the service's terms, not yours.
2. Stock BiRefNet ONNX likely breaks on WebGPU; test on real browsers, ship a WASM fallback.
3. transformers.js v3 vs v4 ambiguity: pin versions and re-test; model cards still show old `@xenova/transformers` snippets.
4. Depth-derived normals band and amplify noise: smooth depth first, treat depth as relative (not metric) and expose a strength slider.
5. DA relative depth is inverse (near = large); normalise per image and watch hair/background halos: mask with matte before use.
6. MediaPipe blendshape L/R inverted when image mirrored.
7. GitHub Pages: no custom headers (no COOP/COEP), 100MB file limit: pull weights from HF CDN; use Cache API.
8. WebGPU not universal (Firefox Linux/Android, older iOS); feature-detect.
9. Marigold/diffusion on MPS is slow and memory-hungry; Marigold licence on v1-1 is OpenRAIL++-M, check.
10. fal prices change and some pages showed $0 placeholders (BiRefNet); query the pricing API at runtime. TripoSplat/Idol target objects, portraits not verified.
11. Python deps beyond torch (mediapipe, onnxruntime) may lack cp314 wheels: verify before committing to 3.14, else pin 3.13 with uv.
12. Photos never leave the device only if the fal path is clearly opt-in and labelled.

## Key sources
- DA3 README https://raw.githubusercontent.com/ByteDance-Seed/Depth-Anything-3/main/README.md
- https://huggingface.co/onnx-community/depth-anything-v2-small , -base , -large
- https://huggingface.co/onnx-community/BiRefNet_lite-ONNX
- https://huggingface.co/Xenova/modnet
- https://huggingface.co/Xenova/face-parsing
- https://huggingface.co/briaai/rmbg-2.0
- https://huggingface.co/prs-eth/marigold-normals-v1-1
- https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker/web_js
- https://huggingface.co/blog/transformersjs-v4
- https://web.dev/blog/webgpu-supported-major-browsers
- fal: https://fal.ai/models/fal-ai/flux-control-lora-depth , /fal-ai/flux-kontext/dev , /fal-ai/trellis-2/retexture/llms.txt , /fal-ai/hunyuan3d/v2 , /fal-ai/triposplat , /microsoft/moge-2/llms.txt , /fal-ai/bria/background/remove/llms.txt
- https://pypi.org/pypi/torch/json (2.15.0 cp314 macOS arm64 verified)
- https://github.com/apple/ml-sharp , https://huggingface.co/apple/Sharp
