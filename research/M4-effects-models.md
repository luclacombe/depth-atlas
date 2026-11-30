# M4 spike: effects and models

Date: 2026-11-30. Questions: which of the lab's 28 looks can run in the browser and what each needs (A), how to get the new signals in a browser (B), which other models are worth it, including a subject mask that works on non-human photos (C), and in which tier each model belongs (D).

Machine for every number below: Apple M3 MacBook (8 cores, 16 GB), Chrome 158 headless with the real Metal WebGPU adapter (`apple / metal-3`, `shader-f16`), onnxruntime-web 1.31.0-dev.20260914 (the build transformers.js 4.3.2 pins), single-threaded WASM as on GitHub Pages. How it was measured: [Method](#method). Code and commands: [spikes/m4-models/README.md](../spikes/m4-models/README.md).

## Recommendation

"Runtime" says what the parallel "local version" design needs to provide. MB = 10^6 bytes, the download.

| Tier | Model / signal | What it unlocks | Size | Warm time (WebGPU / WASM) | Licence | Runtime |
|---|---|---|---|---|---|---|
| **1 Web default** | Depth Anything V2 Small (keep) | every look | 99.1 fp32 / 49.6 fp16 | 0.16 s / 2.8 s | Apache-2.0 | ORT web, both backends |
| 1 | MODNet (keep, "Person" mode) | people | 13.0 fp16 | 0.07 s / 0.77 s | Apache-2.0 | ORT web, both (NCHW on WebGPU) |
| 1 | Depth-derived normals (already in derive) | all 8 clay looks, normal map, terrain, sunset | 0 | in derive | n/a | worker JS |
| 1 | FFT in the derive worker (no model) | fourier_rgb, fourier_swap, fourier_bandpass, raw_relief | 0 | 97 ms per forward + inverse 2D at 1024 (JS) | n/a | worker JS |
| 1 | "Whole scene" subject mode (mask = 1, no model) | landscapes, anything without one subject | 0 | 0 | n/a | derive |
| 1 | TEED edges, lazy | new ink / engraving looks | **0.2** | 0.11 s / 0.74 s | MIT | ORT web, both |
| 1 | DINOv2-small fp16, lazy when a DINO look is picked | the 6 DINO looks | 44.4 | 0.09 s / 2.4 s | Apache-2.0 | ORT web, both |
| **2 Opt-in download** | BiRefNet_lite 1024, WebGPU-patched export (`jiabins0303/birefnet-lite-1024-webgpu`) | "Object" subject mode: animals, objects, buildings, plants | 114.8 fp16 | 1.8 s / **fails** (out of memory) | MIT | ORT web, **WebGPU only** |
| 2 | BiRefNet_lite 512 export (`studioludens/birefnet-lite-512`) as the WASM fallback for "Object" | same, coarser; missed the lighthouse | 98.5 fp16 | 0.78 s / 4.7 s | MIT | ORT web, both |
| 2 | DINOv3 ViT-S/16 | cleaner, smoother DINO colours | 86.4 fp32 | 0.14 s / 1.5 s | DINOv3 License (custom, see below) | ORT web, both |
| **3 Local only** | Marigold normals v1-1 | the lab's detailed clay, normal map, raw_relief | UNet 1.7 GB fp16 (+VAE) | 42-47 s on MPS (lab settings), 8-16 s at 1 step | OpenRAIL++-M | Python + PyTorch (MPS/CUDA) |
| 3 | Depth Anything V2 Base (Large) | sharper face structure (eye sockets) | 194.6 fp16 | 0.29 s / not run | **CC BY-NC 4.0** | ORT web would work; licence keeps it off the hosted site |
| 3 | BiRefNet (full), BEN2 | best masks on CPU | 489.7 / 219.1 fp16 | **fail** on WebGPU; 15 s / 7 s on CPU | MIT / MIT | native onnxruntime (Python) |
| 3 | RMBG-1.4, RMBG-2.0 | good general masks | 88.2 / 513.6 fp16 | 0.27 s / not run (1.4) | **non-commercial** (Bria) | ORT web works for 1.4; licence keeps it local |

Not recommended at any tier: Distill-Any-Depth Small (same look as DA-V2 Small, 3x slower on WebGPU), Depth Anything V3 Small and Metric3D v2 ViT-S (topo lines shatter), MoGe-2 ViT-S (patch artefacts in depth; its normals are smoother than depth-derived ones but lose the detail Marigold has; 141 MB, 0.83 s), U2-Netp, ISNet and ormbg (weak on objects).

**Short answers.**
- **A.** 5 of the 28 looks are already in v0 (raw scene, raw subject, moiré classic, radial, RGB). 13 more are shader-only work on fields v0 already computes (8 clay looks, normal map, topo, terrain, sunset, bayer). 4 need only a new FFT step in the derive worker (the 3 Fourier looks and raw_relief). 6 need one new model, DINOv2-small (44 MB). Nothing needs Marigold to *exist*; Marigold only makes the clay family more detailed.
- **B.** Normals: depth gradients are good enough for the browser; a dedicated model that runs in the browser (MoGe-2) is not better where it matters, and Marigold is ~45 s on native MPS with a 1.7 GB UNet: refuted for the web. DINO: PCA colouring survives at 518 px with DINOv2-small; DINOv3-small is cleaner. FFT: 97 ms forward plus inverse in plain JS at 1024, no WebGPU needed.
- **C.** For non-human photos, BiRefNet_lite is the only permissive model that gave clean masks on all four object photos, but the official ONNX does not run in onnxruntime-web (WebGPU limit, then out of memory). A community re-export runs on WebGPU in 1.8 s. No browser depth model beat DA-V2 Small.

![The 28 lab looks plus two new ink looks, from browser-feasible signals, on the CC0 fishmonger and three CC0 scenes](m4/looks.webp)

*Contact sheet: per photo, the photo, the 28 lab looks in round2.py order, then two new prototypes (`new_ink`, `new_ink_topo`, TEED edges). Signals: DA-V2 Small fp32 depth, BiRefNet_lite 1024 WebGPU export mask, depth-derived normals, DINOv2-small at 518, numpy FFT. Rendered by the lab's own round2.py functions (`explore/m4_looks.py`). Thumbnails alias the fine moiré gratings (moire_hd shows grey columns at this size; full size is clean).*

## A. The 28 looks

Signals: img = photo, lum = luminance, d = depth, eq = equalised depth, m = subject mask, n = normals, dino = DINO features, fft = Fourier transform. "v0" = already shipped. Cost: **S** = a shader (plus a preset) on fields v0 already uploads, **M** = a new step in the derive worker (and maybe a model), **L** = a new model that is heavy or blocked. All looks use the mask, so all of them gain from the non-human subject mode.

| # | Look | Needs | v0? | Browser path | Cost |
|---|---|---|---|---|---|
| 1 | raw_scene_hd | d | yes (Depth raw) | as is | done |
| 2 | raw_subject_hd | eq, m | yes (Depth subject) | as is | done |
| 3 | raw_relief | eq, n, fft, CLAHE | no | Frankot-Chellappa integration of n (2 FFT + 1 inverse) and CLAHE in the worker. With depth-derived normals it adds little detail (the integral is the depth again), but CLAHE alone gives most of the look (contact sheet) | M |
| 4 | normal_map | n, m | no | shader on T2 normals | S |
| 5 | clay_hd | n, m | no | shader | S |
| 6 | topo_hd | eq, m | partly (topo accent) | shader preset: sunset ramp on the lines | S |
| 7 | terrain_hd | eq, n, m | no | shader (bands + shade + contours) | S |
| 8 | bayer_hd | eq, lum, m | no | shader with an 8x8 Bayer matrix; needs lum in a texture (only lumBg is uploaded today) | S |
| 9 | sunset_hd | eq, n, m | no | shader | S |
| 10 | dino_hd | dino, lum, m | no | DINOv2-small + PCA (6 components) + guided filter in the worker | M |
| 11 | dino_texture | dino, m | no | same model, no guided filter | M |
| 12 | dino_blocks | dino, m | no | same model, components 3 to 5 on a 48 grid | M |
| 13 | moire_hd | eq, m | yes (moiré classic) | as is | done |
| 14 | clay_studio | n, m | no | shader | S |
| 15 | clay_chrome | n, m | no | shader | S |
| 16 | clay_foil | n, eq, m | no | shader (hsv in GLSL) | S |
| 17 | clay_scan | ds, n, m | no | shader | S |
| 18 | clay_engraved | n, eq, m | no | shader | S |
| 19 | clay_dino | dino, n, m | no | DINO model + shader | M |
| 20 | clay_dither | n, m | no | shader | S |
| 21 | clay_xray | n, m | no | shader | S |
| 22 | moire_radial | eq, m | yes (moiré radial) | as is | done |
| 23 | moire_rgb | eq, m | yes (moiré RGB) | as is | done |
| 24 | fourier_rgb | lum, eq, n, fft | no | 3 forward + 3 inverse FFTs in the worker (~0.3 s), result as a texture | M |
| 25 | fourier_swap | lum, eq, fft | no | 2 forward + 1 inverse (~0.15 s) | M |
| 26 | fourier_bandpass | lum, eq, fft | no | keep the spectrum; a band slider reruns 1 inverse FFT (~50 ms in the worker, not per frame) | M |
| 27 | dino_moire | dino, eq, m | no | DINO model + moiré shader | M |
| 28 | dino_topo | dino, m | no | DINO model + contour shader | M |
| + | photo | img | yes | as is | done |
| new | new_ink, new_ink_topo | edges, eq, m | no | TEED (0.2 MB) in the signals worker + shader | S/M |

Groups that share one new signal:
- **Normals** (clay_hd, clay_studio, clay_chrome, clay_foil, clay_scan, clay_engraved, clay_dither, clay_xray, normal_map, terrain_hd, sunset_hd, raw_relief): v0 already computes normals from depth (`derive.ts`, k 500). So 11 of 12 are shader-only. Quality: see B.
- **DINO features** (dino_hd, dino_texture, dino_blocks, clay_dino, dino_moire, dino_topo): one model, one worker step.
- **FFT** (fourier_rgb, fourier_swap, fourier_bandpass, raw_relief): no model, one worker step.

## B. New signals, measured

### Normals

![Normals from depth gradients, from MoGe-2 ViT-S, and from Marigold, rendered as normal_map, clay_hd, clay_chrome, clay_studio and raw_relief](m4/normals.webp)

| Source | Size | Time | Look |
|---|---|---|---|
| Depth gradients (v0 derive, k 500 on blur(ds, 1.5)) | 0 | part of derive (~0.9 s total today) | Strong, slightly exaggerated relief, bright halos on silhouette steps (whiskers, petal edges). Faces read well at avatar size. |
| MoGe-2 ViT-S normal (`Ruicheng/moge-2-vits-normal-onnx`, MIT) | 140.9 MB fp32 | WebGPU 0.83 s warm (first 0.92 s); CPU 1.7 s | Smooth and plausible, closest to Marigold in overall orientation, but loses fine detail (teeth, eyes, wrinkles). Its depth has a visible patch grid on skies. Not worth 141 MB. |
| Metric3D v2 ViT-S (`onnx-community/metric3d-vit-small`) | 150.7 MB fp32 | WebGPU 0.45 s with NCHW layout (0.32 s with the default layout but the output is wrong) | Depth noisy at 518; not pursued. |
| Marigold normals v1-1 (the lab's) | UNet 1.7 GB fp16 (`prs-eth/marigold-normals-v1-1`) | native PyTorch MPS on the M3, 1024 processing: **42 to 47 s** with the lab's 4 steps x 4 ensemble (boots 105 s under memory pressure), **8 to 16 s** with 1 step x 1 (fishmonger 41.8 / 13.8 s; cat 42.5 s under memory pressure) | The detail the lab looks have (wrinkles, teeth, cat eyes, sunflower seeds). |

Marigold in the browser: **refuted.** It is a Stable Diffusion 2 UNet (~865 M parameters) run 16 times (4 steps x 4 ensemble) plus a VAE at 768-1024 px. Native Metal through PyTorch already takes 42-47 s per photo on this M3, and there is no reason to expect onnxruntime-web on WebGPU to beat it (not measured). The only ONNX export found (`julienkay/Marigold`) is fp32 only: a 1.36 GB text encoder and a UNet of about 3.5 GB (865 M parameters x 4 bytes), above what a 32-bit WASM heap can stage during session creation (the same `bad_alloc` wall BiRefNet hits, below). Not measured in the browser for that reason.

Verdict: keep depth-derived normals for the web; consider a lower `k` (300) or a mask-edge guard for the clay looks (not done here). Marigold stays local (tier 3); the clay looks are recognisable without it.

### DINO features

![DINOv2-small at 518 and 1022 px, DINOv3-S/16 at 512 and 1024 px, as dino_hd, dino_texture, dino_topo and clay_dino](m4/dino.webp)

The lab used DINOv2-**base** at 1344 px with 4 half-patch shifts and a guided filter. Browser recipe tested: one pass, PCA over the subject's patches to 6 components, bicubic to 1024, guided filter with luminance (`explore/m4_looks.py`).

| Model | Input | Patches | Size | WebGPU warm | WASM warm | CPU |
|---|---|---|---|---|---|---|
| DINOv2-small (`onnx-community/dinov2-small`) fp32 | 518 | 37 x 37 | 88.5 MB | 0.14 s | 2.2 s | 0.35 s |
| DINOv2-small fp16 | 518 | 37 x 37 | 44.4 MB | 0.09 s | 2.4 s | |
| DINOv2-small fp32 | 1022 | 73 x 73 | 88.5 MB | not run | | 3.3 s |
| DINOv3 ViT-S/16 (`onnx-community/dinov3-vits16-pretrain-lvd1689m-ONNX`) fp32 | 512 | 32 x 32 | 86.4 MB | 0.14 s | 1.5 s | 0.24 s |
| DINOv3 ViT-S/16 fp32 | 1024 | 64 x 64 | 86.4 MB | not run | | 2.1 s |

- **The PCA colouring survives** at 518 with the small model: same part-based colours (cap, face, shirt; cat ears, nose, fur), with a visible patch texture, which is what dino_texture and dino_blocks want anyway.
- At 1022 DINOv2 shows its known artefact tokens (blotches); 518 looks better.
- DINOv3-small gives smoother, cleaner parts with no artefacts; it suits dino_hd and clay_dino better and dino_texture less. Its licence is custom (below).
- Browser outputs match CPU: fp32 r = 1.000000, fp16 r = 0.9996 (WebGPU) / 0.99995 (WASM). PCA colours are not sensitive at that level.

### FFT

No model. A plain JS radix-2 FFT (`spikes/m4-models/src/bench.ts`, Float64) in Chrome: one forward plus one inverse 2D transform at 1024 takes **97 ms** (20 ms at 512), round-trip error 5e-15. The three Fourier looks need 2 to 6 transforms, so 0.1 to 0.3 s once per photo in the derive worker. WebGPU is not needed; a WGSL FFT would be extra code for a step that already fits the budget.

## C. Models

### C1. Subject masks for non-human photos

![Masks from each model on the CC0 fishmonger and five CC0 scenes](m4/masks.webp)

![Bands muted rendered with each mask (depth fixed to DA-V2 Small)](m4/masks-bands.webp)

| Model (ONNX repo) | Licence | Size (fp16) | WebGPU warm / first | WASM warm | Browser = CPU? | Quality on the 5 scenes |
|---|---|---|---|---|---|---|
| MODNet (`Xenova/modnet`, v0) | Apache-2.0 | 13.0 | 0.07 s / 0.13 s | 0.77 s | IoU 0.997 | cat, boots, sunflower OK; lighthouse empty |
| BiRefNet_lite (`onnx-community/BiRefNet_lite-ONNX`) | MIT | 114.5 | **fails** (storage buffers, then out of memory) | **fails** (out of memory) | | **best**: clean cat, boots, lighthouse, sunflower; empty on the landscape |
| BiRefNet_lite 1024 WebGPU export (`jiabins0303/birefnet-lite-1024-webgpu`) | MIT | 114.8 | **1.78 s** / 1.88 s (create 2.5 s) | fails (out of memory) | IoU 0.988, r 0.945 (fp16 maths on GPU) | same as above |
| BiRefNet_lite 512 export (`studioludens/birefnet-lite-512`) | MIT | 98.5 | 0.78 s / 1.26 s (create 2.7 s) | 4.7 s | IoU 0.9998 | good, but **missed the lighthouse** entirely |
| BiRefNet (`onnx-community/BiRefNet-ONNX`) | MIT | 489.7 | fails (as BiRefNet_lite) | | | good; on the landscape picks the mountain |
| BEN2 (`onnx-community/BEN2-ONNX`) | MIT | 219.1 | fails ("Invalid ShaderModule LayerNorm") | 42.2 s | | over-segments: takes the ground with the lighthouse, most of the landscape |
| ISNet general (`imgly/isnet-general-onnx`) | MIT card (DIS code Apache-2.0) | 88.2 | 0.27 s / 0.30 s | 6.8 s | IoU 0.999 | boots almost empty, shirt half missing |
| ormbg (`onnx-community/ormbg-ONNX`) | Apache-2.0 | 88.1 | 0.27 s | not run | IoU 0.9995 | weak on objects (trained for people) |
| U2-Netp (`BritishWerewolf/U-2-Netp`) | Apache-2.0 | 4.6 (fp32) | 0.07 s | 0.89 s | IoU 1.0 | weak: sunflower centre only, boots grey |
| RMBG-1.4 (`briaai/RMBG-1.4`) | **Bria, non-commercial** | 88.2 | 0.27 s | 6.8 s | IoU 0.995 | good, over-segments ground |

Why the official BiRefNet ONNX fails in the browser (worth knowing for any model): (1) its `Split` nodes have 16 and 32 outputs and its patch `Concat` nodes 16 to 1024 inputs; onnxruntime-web's WebGPU kernels bind one storage buffer per tensor, and Chrome on Metal allows 10 per shader stage. A graph rewrite (`explore/m4_split_concat.py`: Split into Slices, Concat into a tree) fixes that. (2) Then 420 nodes of its deformable convolution fall back to the CPU provider and the 32-bit WASM heap runs out (`std::bad_alloc`). The `jiabins0303` export rewrites that part too ("weights unchanged, graph rewritten"). It is a single-person repo: pin the revision, and for production mirror the file to an account the project controls (MIT allows it).

Whole-scene mode (mask = 1) on the landscape and on the lighthouse with MODNet: moiré and topo still work; bands turns the flat sky into one large band (`masks-bands.webp`, lake row). Fine as the free default for scenes, the "Object" model for photos with one subject.

### C2. Better depth

![Topo mono with each depth model, mask fixed to BiRefNet_lite](m4/depth-topo.webp)

![Face and cat at 1:1, topo and moiré, for DA-V2 Small, Distill-Any-Depth Small, MoGe-2 and DA-V2 Base](m4/depth-zoom.webp)

| Model | Licence | Size | WebGPU warm / first | WASM warm | Browser = CPU? | Rendered |
|---|---|---|---|---|---|---|
| DA-V2 Small (v0) | Apache-2.0 | 99.1 fp32 | 0.16 s / 0.21 s | (M0) | r 1.0 | clean contours (baseline) |
| DA-V2 Small fp16 | Apache-2.0 | 49.6 | 0.11 s | 2.85 s | r 0.99995 | (M0: fragments topo on WebGPU) |
| Distill-Any-Depth Small (`open-noodle/distill-any-depth-small`) | MIT card (upstream cards say MIT and Apache-2.0) | 100.9 | 0.47 s / 0.69 s | 2.73 s | r 1.0 | indistinguishable from DA-V2 Small |
| Depth Anything V3 Small (`onnx-community/depth-anything-v3-small`) | Apache-2.0 | 105.3 | 0.22 s / 0.91 s | 2.67 s | r 1.0 | soft and noisy at 504: topo shatters on every photo |
| Metric3D v2 ViT-S | CC0 card, BSD-2 code | 150.7 | 0.45 s (NCHW) | 4.70 s | default layout wrong (r 0.0006), NCHW r 1.0 | noisy, shatters topo |
| MoGe-2 ViT-S | MIT | 140.9 | 0.83 s / 0.92 s | 11.9 s | r 1.0 | patch grid on faces and skies |
| DA-V2 Base | **CC BY-NC 4.0** | 194.6 fp16 | 0.29 s / 0.33 s | not run | r 0.9996 | sharper: eye sockets and mouth, the "Large look" in part |

No permissive browser model beat DA-V2 Small for these effects. DA-V2 Base is visibly better on faces but non-commercial.

### C3. Other models that unlock looks

- **TEED edge detector** (`Shaboomi/teed-onnx`, MIT, 58 K parameters, **0.2 MB**): crisp line art at 1024 in 0.11 s on WebGPU, 0.74 s on WASM, browser = CPU (r 1.0). Two prototypes on the contact sheet: `new_ink` (ink drawing heavier where the subject is near) and `new_ink_topo` (edges over depth contours, an engraving). Cheapest new look found. Note: this export's output floor is ~0.44, not 0; stretch it.
- **SlimSAM** (`Xenova/slimsam-77-uniform`, Apache-2.0, 12.2 + 8.6 MB fp16) or SAM 2.1 tiny (Apache-2.0 upstream, ~78 MB fp16): tap-to-select the subject, a different answer to non-human photos. Not measured.
- Not usable: PiDiNet edges (research only), SegFormer ADE20K semantic regions (NVIDIA non-commercial), Sapiens normals/depth (CC BY-NC, humans only), Depth Pro (Apple research-only, 1.9 GB fp16), UniDepth (CC BY-NC code). No ONNX found for DSINE, StableNormal or Lotus normals.

## Licences

Read from the model cards and upstream LICENSE files at the pinned revisions (`spikes/m4-models/models.json`), 2026-11-30.

| Model | Licence | Source read |
|---|---|---|
| DA-V2 Small, MODNet | Apache-2.0 | [card](https://huggingface.co/onnx-community/depth-anything-v2-small), [card](https://huggingface.co/Xenova/modnet) |
| BiRefNet, BiRefNet_lite and both community exports | MIT | [upstream LICENSE](https://raw.githubusercontent.com/ZhengPeng7/BiRefNet/main/LICENSE), [1024 export](https://huggingface.co/jiabins0303/birefnet-lite-1024-webgpu), [512 export](https://huggingface.co/studioludens/birefnet-lite-512) |
| BEN2 | MIT | [LICENSE](https://raw.githubusercontent.com/PramaLLC/BEN2/main/LICENSE) |
| TEED | MIT | [card](https://huggingface.co/Shaboomi/teed-onnx), [upstream](https://raw.githubusercontent.com/xavysp/TEED/main/LICENSE) |
| DINOv2-small | Apache-2.0 | [upstream card](https://huggingface.co/facebook/dinov2-small) |
| DINOv3 ViT-S/16 | DINOv3 License (custom): royalty-free use, redistribution must carry the licence, no reverse engineering, trade controls; upstream repo gated, ONNX mirror not | [LICENSE](https://raw.githubusercontent.com/facebookresearch/dinov3/main/LICENSE.md) |
| MoGe-2 | MIT | [code](https://raw.githubusercontent.com/microsoft/MoGe/main/LICENSE), [weights card](https://huggingface.co/Ruicheng/moge-2-vits-normal) |
| DA3 Small | Apache-2.0 | [card](https://huggingface.co/depth-anything/DA3-SMALL) |
| Marigold normals v1-1 | CreativeML OpenRAIL++-M (use restrictions, commercial use allowed, must be passed on) | [card](https://huggingface.co/prs-eth/marigold-normals-v1-1) |
| DA-V2 Base / Large | CC BY-NC 4.0 | [card](https://huggingface.co/onnx-community/depth-anything-v2-base) |
| RMBG-1.4 | Bria custom, non-commercial | [card](https://huggingface.co/briaai/RMBG-1.4) |
| RMBG-2.0 | CC BY-NC 4.0, gated | [card](https://huggingface.co/briaai/RMBG-2.0) |
| ISNet | `onnx-community/ISNet-ONNX` says **AGPL-3.0** with no explanation; `imgly/isnet-general-onnx` says MIT; DIS code is Apache-2.0 | [imgly card](https://huggingface.co/imgly/isnet-general-onnx) |

**What non-commercial (NC) means here.** The app's code stays MIT whatever models it loads. The question is who *uses* the weights and how. If the hosted site downloads an NC model by default, the project is using it for everyone who visits, and MIT tells forks they may deploy commercially, which the weights forbid: keep NC models off the hosted defaults and off any list the site serves. If a user, on their own machine, downloads an NC model from its original source for a personal profile picture, the user is the licensee and the use is non-commercial; the app only needs to show the licence and a link before the download, never bundle or mirror the file, and not imply it is MIT. "Personal" stops being clear if the avatar is used for a business; the UI should say "non-commercial use only". RMBG-2.0 is also gated (needs a Hugging Face login), so a browser cannot fetch it anonymously anyway.

## Method

- Photos: the CC0 fishmonger (top-centred square crop, as the app) and the five CC0 scenes in `tools/scenes/` (centred square), at 1024.
- Every model ran first on onnxruntime 1.32 CPU in Python (`explore/m4_signals.py`), on the exact ONNX file the browser loads. That run also wrote the preprocessed input tensor, so the browser bench ran on identical numbers.
- Browser bench (`spikes/m4-models/`): onnxruntime-web directly (the transformers.js classes do not know half of these models), one config per fresh page. `createMs` = session creation from bytes already in memory (the cached load); first run includes shader compilation; warm = median of 5 runs (2 on WASM); every run reads the outputs back. Times are for the cat photo; inputs are fixed-size so the photo does not matter.
- Correctness: every browser output was compared with the CPU output (`explore/m4_compare.py`, `spikes/m4-models/results/compare_gpu.txt`). That is how the Metric3D layout bug showed up.
- Quality: by rendering, as in M0. `appref` (the app's Python twin) renders topo mono, moiré sunset and bands muted with each depth or mask; round2.py renders the lab looks.
- Raw data: `spikes/m4-models/results/*.json`, `cpu_times.jsonl`, `marigold_times.jsonl`, `tables.md`.

## Not measured

- Phones (iPhone Safari, Android Chrome): the BiRefNet 1024 export's memory and time, and whether iOS WebGPU limits allow it. The hosted site would need a test page for that.
- Marigold in the browser (reasons above), and the DINO models at 1022/1024 on WebGPU.
- Memory per model in the browser (M0 did this for the v0 models only).
- Download time on a slow link for the opt-in models (114.8 MB at 50 Mbit/s is about 18 s).
- SlimSAM / SAM 2.1 tap-to-select.
- Lab reference columns with DA-V2 Large + Marigold: the lab's own sheets are private and were not opened; the comparison here is against the lab's code on public photos.

## Open questions for the owner

1. Is ~115 MB and ~1.8 s (WebGPU only) acceptable for an opt-in "Object" mode, with the 98.5 MB 512 export as the WASM fallback? Or start with the free "Whole scene" mode only?
2. Should the 6 DINO looks ship (44 MB more, loaded only when one is picked)? DINOv2 (Apache) or DINOv3 (cleaner, custom licence)?
3. Are depth-derived normals good enough for the clay family on the web, or do you want Marigold quality, which means the local version?
4. Are the TEED ink looks worth adding (0.2 MB)?
5. For the local version: should NC models (DA-V2 Base/Large, RMBG) be offered as user downloads with a "non-commercial only" notice, or left out entirely?
