# M0 browser models spike: report

Run on 2026-11-29. Machine: MacBook with Apple M3 (8 cores), 16 GB unified memory, macOS 27.0.1. Browser: Google Chrome 158.0.8127.38, headless via Playwright 1.65.1, with a real Metal WebGPU adapter (`apple / metal-3`, `shader-f16` available, `maxBufferSize` and `maxStorageBufferBindingSize` 4096 MB). Phones were not tested (that needs HTTPS hosting): **M1 must run this page on one iPhone and one Android phone.**

## TL;DR

| Question | Verdict |
|---|---|
| Preprocessing parity with Python | **PASS.** On the same crop, browser WASM fp32 vs onnxruntime CPU fp32 gives depth r = 1.00000 (518 and 1036) and mask IoU = 1.0000 on all 3 portraits. Raw tensors agree within 1e-3 relative. The preprocessing gate also passes. |
| 1036 accepted? | Yes. The ONNX graph is fully dynamic (output `14*floor(h/14)`). Warm times: WebGPU fp16 0.87 s, fp32 1.56 s; WASM 21-22 s on one thread, 7.1 s on 4. |
| Keep the 1036 pass? | **Drop it** (518 everywhere). The 1036 output is *softer*, not more detailed (its high-frequency energy is 0.83-0.91x that of 518). It costs 8-10x the time and 1.8-2.9 GB of GPU-process memory. This agrees with the Python session's kd = 0.12 render check (`research/M0.md`). |
| WebGPU fp16 for DA-V2 | **Not clean enough for topo.** r = 0.9999, yet topo mono contours fragment on the face (`results/topo_noise_vs_shift.png`); moiré is barely affected. WebGPU **fp32** is exact and takes 155-159 ms warm. Recommend fp32 depth on WebGPU (94.5 MB) unless the parent accepts the topo damage. |
| q8 (either model) | **Never.** Depth r inside the mask is 0.997-0.999, yet moiré speckles and topo shatters on all 3 portraits. The Python session is right: r is the wrong metric here. MODNet q8 also loses the hair on the dark-background portrait (IoU 0.81, and Python gives the same). |
| WASM fp16 | **Use it for the fallback, for both models.** Output matches fp32 (depth raw r 0.999998, MODNet IoU ≥ 0.99996) and renders identically. Warm: 2.83 s depth and 0.77 s mask (1 thread), vs 2.70 / 0.77 s for fp32. Download is half: 47 + 12 MB. |
| MODNet on WebGPU | **Broken by default** (IoU 0.64-0.80). onnxruntime-web's WebGPU EP computes a 3x3 Conv with 99 input channels wrong under the default NHWC layout. **Fix: `preferredLayout: 'NCHW'`, for MODNet only.** That gives IoU 0.9997-1.0 and 73 ms warm in fp16. |
| WebGPU → WASM fallback | **Must use a fresh worker.** transformers.js chains every session creation and every run on one promise with no catch. After one WebGPU failure, every later call in that JS realm fails with the same error, including the WASM fallback (tested). |
| Network hosts | Only `huggingface.co` and `us.aws.cdn.hf.co` (plus `self` and `blob:`). The production build with the CSP from foundation.md §6 had **0 violations and 0 console errors.** |
| Warm `compute()` < 6 s (M-series, WebGPU) | Met easily, about 0.6 s: decode+crop ~0.15 s, depth 0.16 s (fp32), mask 0.07 s, pre/post ~0.13 s. The WASM fallback on one thread takes ~4 s. |
| Cold start < 60 s at 50 Mbit/s | Met. Estimated ~19 s for WebGPU (fp32 depth) and ~15 s for the WASM fallback (see below). |

## Version pins

| Thing | Pin |
|---|---|
| `@huggingface/transformers` | 4.3.2 (exact; latest stable on 2026-11-29) |
| `onnxruntime-web` (exact dependency of transformers.js) | 1.31.0-dev.20260914-8d85527a0 |
| `onnx-community/depth-anything-v2-small` revision | `4472b7362082ad9968fee890ca0f1e5aca36b93d` |
| `Xenova/modnet` revision | `fa2fa546052fba4c08921230a26cc69a333fca12` |
| Python reference | onnxruntime 1.32.0 (CPU) and Pillow, from `explore/` |
| Tooling | Vite 8.4.0, TypeScript 7.0.2, Playwright 1.65.1, @webgpu/types 0.1.74 |

dtype to file: fp32 → `onnx/model.onnx`, fp16 → `onnx/model_fp16.onnx`, q8 → `onnx/model_quantized.onnx`. Every variant takes and returns float32 tensors (the fp16 models cast internally), so one Float32 preprocessing feeds all dtypes. File sizes: DA-V2 99.1 / 49.6 / 27.3 MB, MODNet 25.9 / 13.0 / 6.6 MB.

## Timings

Measured on one portrait (`plain-lindgren.jpg`) at the 1024 crop. Each config ran in a fresh browser context with the Cache API cleared.
- **Cached load**: a new page in the same context, weights served from the transformers.js cache. This is session creation only.
- **First**: the first inference in the cold page. It includes WebGPU shader compilation. All contexts share one GPU process, so in-memory pipeline caches carry over between configs, and 1036 "first" runs after 518 in the same session. Treat "first" as optimistic.
- **Warm**: the median of 3 more inferences.

Times exclude preprocessing (20-45 ms) and postprocessing (~70 ms for depth, ~7 ms for mask). Raw data: `results/{full,nchw,wasmfp16,mem,coi,coifp16}.json`.

| model | backend | dtype | size | weights (MB) | cached load (ms) | first (ms) | warm (ms) |
|---|---|---|---|---|---|---|---|
| depth | WebGPU | fp32 | 518 | 94.5 | 438-538 | 218-254 | **155-159** |
| depth | WebGPU | fp32 | 1036 | | | 1743 | 1558 |
| depth | WebGPU | fp16 | 518 | 47.4 | 424-449 | 153-704 | 108-109 |
| depth | WebGPU | fp16 | 1036 | | | 876 | 870 |
| depth | WebGPU NCHW | fp16 | 518 | 47.4 | 397 | 360 | 130 |
| depth | WASM, 1 thread | fp32 | 518 | 94.5 | 490 | 3001 | 2702 |
| depth | WASM, 1 thread | fp32 | 1036 | | | 23430 | 22506 |
| depth | WASM, 1 thread | **fp16** | 518 | 47.4 | 502-503 | 2934-2952 | **2834-2837** |
| depth | WASM, 1 thread | q8 | 518 | 26.0 | 409 | 2792 | 2731 |
| depth | WASM, 1 thread | q8 | 1036 | | | 21481 | 21367 |
| depth | WASM, 4 threads (COI) | **fp16** | 518 | 47.4 | 519 | 1167 | **862** |
| depth | WASM, 4 threads (COI) | fp32 | 518 | 94.5 | 483 | 1248 | 1010 |
| depth | WASM, 4 threads (COI) | q8 | 518 | 26.0 | 428 | 1202 | 838 |
| depth | WASM, 4 threads (COI) | q8 | 1036 | | | 7191 | 7106 |
| mask | WebGPU NCHW | **fp16** | 512 | 12.4 | 305-321 | 111-418 | **73** |
| mask | WebGPU NCHW | fp32 | 512 | 24.7 | 310 | 321 | 82 |
| mask | WebGPU NHWC (wrong output) | fp16 | 512 | 12.4 | 330 | 478 | 65 |
| mask | WASM, 1 thread | **fp16** | 512 | 12.4 | 309-313 | 816-830 | **772-786** |
| mask | WASM, 1 thread | fp32 | 512 | 24.7 | 278 | 864 | 765 |
| mask | WASM, 1 thread | q8 | 512 | 6.3 | 389 | 909 | 856 |
| mask | WASM, 4 threads (COI) | **fp16** | 512 | 12.4 | 346 | 410 | **240** |
| mask | WASM, 4 threads (COI) | q8 | 512 | 6.3 | 377 | 422 | 303 |

Thread count is read from `env.backends.onnx.wasm.numThreads` after init: 1 without cross-origin isolation, 4 with it.

Fixed costs on every backend:
- The ORT binary `ort-wasm-simd-threaded.asyncify.wasm`: 25.7 MB raw, 6.8 MB gzip. Check in M1 that GitHub Pages serves it gzipped. It is fetched from `self` even on WebGPU, along with its 53 KB `.mjs`.
- The transformers.js chunk: 580 KB (165 KB gzip). Its dynamic `import()` takes 81-225 ms.
- Decode + 1024 crop: 125-220 ms on a 3260x4118 JPEG. This is inflated by a second full decode the spike uses to read the size (see `imageops.ts`; the app reads it from `<img>`).

**Cold start.** The measured cold loads (3 s to 147 s) mostly reflect HF CDN cache state and this Mac's erratic network: 94.5 MB once took 11 s, while 26 MB took 61 s. They say nothing about the app, and there was no throttling. Estimate instead: bytes at 50 Mbit/s (6.25 MB/s) + import + cached load + first inference.
- **WebGPU recommended** (DA-V2 fp32 94.5 + MODNet fp16 12.4 + ORT 6.8 = 114 MB): 18.2 s + ~1.2 s ≈ **19 s**. With fp16 depth: 67 MB ≈ 12 s.
- **WASM fallback** (DA-V2 fp16 47.4 + MODNet fp16 12.4 + ORT 6.8 = 67 MB): 10.7 s + ~4.7 s ≈ **15 s**. When the fallback follows a failed WebGPU attempt, the depth weights are downloaded again if the dtypes differ (fp32 vs fp16). An all-fp16 choice would avoid that.

## Memory

Signals sampled per config:
- macOS `footprint` (phys_footprint, which includes Metal/IOAccelerator memory) of Chrome's GPU and renderer processes.
- `ps` RSS of the same processes.
- `performance.memory` (JS heap only, 50-165 MB; useless for WASM or GPU memory).

Only footprint is meaningful. The GPU process's RSS stayed at 75-190 MB while its footprint reached 2.9 GB, because Metal buffers do not count in RSS. The footprint calls run one after another, so the real sampling interval is about 1-3 s. Treat the peaks as lower bounds; ORT's buffer pool and the WASM heap hold their high-water marks, which helps.

The 518-only rows below come from `results/mem.json`: one model per context, one image, no exports. The 1036 rows come from the full matrix, where the peak covers both sizes.

| model | backend | dtype | size | GPU-process peak (MB) | renderer peak (MB) |
|---|---|---|---|---|---|
| depth | WebGPU | fp32 | 518 | 669 | 854 |
| depth | WebGPU | fp16 | 518 | 246-432 (two runs) | 704 |
| depth | WASM | fp16 | 518 | 166 | 778 |
| mask | WebGPU NCHW | fp16 | 512 | 311 | 301 |
| mask | WASM | fp16 | 512 | 189 | 649 |
| depth | WebGPU | fp32 | 1036 (+518) | 2888 | 795 |
| depth | WebGPU | fp16 | 1036 (+518) | 1802 | 649 |
| depth | WASM | fp32 | 1036 (+518) | 142 | 1701 |

Not measured: both models loaded together in one worker, which is what the app does. A rough sum for WebGPU (fp32 depth + fp16 MODNet) is ~1 GB GPU + ~1 GB renderer. That is above the spec's "< 1.5 GB peak" if the target means the total across processes. M1 should measure the real worker and decide how to count. fp16 depth on WebGPU would save ~0.4 GB.

## Correctness vs the Python reference (onnxruntime CPU fp32, same crop)

How `ref.py` works:
1. It reads the 1024 crop the browser exported (`out/<image>/crop1024.rgb`).
2. It preprocesses that crop with Pillow: `BICUBIC` to 518/1036 for depth, `BILINEAR` to 512 for MODNet. These are HF's Python processors.
3. It runs the same pinned ONNX files, then the same bilinear upsample and p1..p99.5 normalisation.
4. It compares the results. Depth: Pearson r over the whole crop and inside the Python fp32 mask (fg). Mask: IoU at 0.5.

Gates (exit code):
- Preprocessing: browser input tensors vs Pillow must differ by at most 0.018 on at most 0.1 % of values. **PASS.** Bicubic differs by one 8-bit level (1/255/0.224 = 0.0175) on ≤ 0.01 % of values, because Pillow uses 22-bit fixed-point weights. Bilinear matched within 1e-7.
- Browser WASM fp32: depth r ≥ 0.999, mask IoU ≥ 0.99, raw max relative error ≤ 1e-3. **PASS.**
- Every other browser row below r 0.999 / IoU 0.99 is flagged. Currently flagged: the NHWC MODNet rows, q8 mask, and 1036 fp16/q8 depth.

| source | model | size | plain-lindgren | outdoor-fishmonger | glasses-hammock |
|---|---|---|---|---|---|
| **browser WASM fp32** | depth | 518 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 |
| **browser WASM fp32** | depth | 1036 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 |
| browser WebGPU fp32 | depth | 518 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 |
| browser WASM fp16 | depth | 518 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 0.99999 | r 1.00000 / fg 1.00000 |
| browser WebGPU fp16 | depth | 518 | r 0.99994 / fg 0.99995 | r 0.99994 / fg 0.99971 | r 0.99998 / fg 0.99993 |
| browser WebGPU fp16 | depth | 1036 | r 0.99843 / fg 0.99974 | r 0.99957 / fg 0.99841 | r 0.99937 / fg 0.99938 |
| browser WASM q8 | depth | 518 | r 0.99965 / fg 0.99935 | r 0.99953 / fg 0.99689 | r 0.99961 / fg 0.99890 |
| python CPU q8 (error of the weights themselves) | depth | 518 | r 0.99965 / fg 0.99945 | r 0.99948 / fg 0.99635 | r 0.99953 / fg 0.99869 |
| **browser WASM fp32** | mask | 512 | IoU 1.0000 | IoU 1.0000 | IoU 1.0000 |
| browser WASM fp16 | mask | 512 | IoU 1.0000 | IoU 1.0000 | IoU 1.0000 |
| browser WebGPU NCHW fp32 | mask | 512 | IoU 1.0000 | IoU 1.0000 | IoU 1.0000 |
| browser WebGPU NCHW fp16 | mask | 512 | IoU 0.9997 | IoU 1.0000 | IoU 0.9999 |
| browser WebGPU NHWC (default) fp32 | mask | 512 | IoU 0.6567 | IoU 0.6847 | IoU 0.7982 |
| browser WebGPU NHWC (default) fp16 | mask | 512 | IoU 0.6385 | IoU 0.6838 | IoU 0.7967 |
| browser WASM q8 | mask | 512 | IoU 0.8067 | IoU 0.9977 | IoU 0.9916 |
| python CPU q8 (error of the weights themselves) | mask | 512 | IoU 0.8069 | IoU 0.9978 | IoU 0.9916 |

Per-row data, including raw-tensor r and max abs diff, is in `results/ref.json`. Contact sheet: `results/masks_sheet.png`.

**The decode step is outside this check**, because both sides use the browser's crop. `decode_check.py` compares Chrome's decode + crop with a Pillow decode + crop of the same JPEG:
- Pixels differ by 0.7-1.8 levels on average (p99 7-12). That is mostly the resampler: all three files carry ICC profiles, but the mean shift is only -0.15 levels.
- Downstream: depth r inside the mask is 0.99984-0.99997 and mask IoU 0.999.
- Topo renders from the two crops look the same (`results/topo_noise_vs_shift.png`, columns 1-2). The local structure shifts smoothly, which is harmless.

For M1 fixtures, store the browser-made 1024 crop (or generate fixtures from it) so the dev page compares like with like.

## 1036 verdict

- **Accepted**: yes. DA-V2's ONNX has dynamic H/W and outputs 1036x1036. No errors on any backend.
- **Survives**: yes, on every backend on this 16 GB M3. WebGPU peaks at 2.9 GB GPU-process footprint in fp32 and 1.8 GB in fp16 (vs 0.25-0.67 GB at 518). WASM keeps it in the renderer (1.3-1.7 GB).
- **Time**: WebGPU 0.87 s (fp16) and 1.56 s (fp32), 8-10x the 518 time. WASM 21-23 s on one thread, 7.1 s on 4.
- **Safe**: desktop WebGPU only. Phones are untested, but a 1.8 GB GPU footprint is likely more than an iOS Safari tab is allowed.
- **Worth it**: no.
  - `compare_scales.py` applies the spec's merge to the raw browser WASM fp32 depth, then normalises: LSQ-align 1036 to 518, take `blur(lo,6) + (hi - blur(hi,6))`, normalise.
  - The merge changes the normalised depth by 0.0013-0.0030 on average (p99 0.026-0.050), mostly at silhouette edges.
  - 1036's own high-frequency energy is 0.83-0.91x that of 518: the model is *smoother* at 1036, not sharper. See `out/*/scales.png` (lo | hi | merged | |merged-lo| x8).
  - The visual check at kd = 0.12 is the Python session's (`research/M0.md`). It found the merge not visible. Recommend 518 everywhere and deleting the merge.

## fp16 and q8 verdicts (r is not enough: render the effects)

The effects amplify small local depth errors in near-flat regions. The moiré phase spans ~11 cycles over a face, and topo draws contours of a histogram-equalised field. So the depth's Pearson r says little.

`render_q8.py` feeds the browser's own exports through `explore/appref` (moiré sunset and topo mono; mask = browser WASM fp32). The images are the evidence: `out/*/q8_render.png`, `results/fp16_zoom.png`, `results/topo_noise_vs_shift.png`.

I tried three scalar proxies, each measured inside the mask:
- (a) rms of the high-passed difference to fp32 (`render_q8.py --wobble`, σ 4)
- (b) pixel-scale roughness of the depth
- (c) roughness of the equalised `eq` field

None separates harmless from harmful error cleanly. Switching only the decoder (Chrome vs Pillow) moves (a) by 5-9 %. WebGPU fp16 moves it by 4-11 % and q8 by 22-41 %. Yet only fp16 and q8 visibly fragment the topo lines. Judge dtypes by rendering. The Python session's moiré phase-wobble metric is the better automated proxy.

| depth variant | r inside mask | (a) local diff | look |
|---|---|---|---|
| WASM fp16 | 0.99999-1.00000 | 0.9-1.6 % | identical to fp32 |
| WebGPU fp32 | 1.00000 | ~0 | identical to fp32 |
| fp32 from a Pillow-decoded crop (reference point) | 0.99984-0.99997 | 5.4-9.4 % | same look, smoothly shifted |
| WebGPU fp16 | 0.99970-0.99995 | 3.8-10.7 % | moiré nearly unchanged; **topo contours jagged and fragmented on the face** |
| WASM q8 | 0.99689-0.99935 | 21.6-40.6 % | moiré speckles, topo shatters, on all 3 portraits |

- **q8: never, for either model.** This agrees with `research/M0.md`. Their lower r of 0.995 comes from different photos; the visual verdict is the same. MODNet q8 also drops the hair on `plain-lindgren` (IoU 0.807 in the browser and in Python, so it is the quantised weights, not the browser). On one thread q8 is not even faster.
- **WebGPU fp16 for DA-V2: not recommended for topo-style effects.** It computes in half precision on the GPU. Python CPU fp16 gives r = 1.00000 because the CPU path upcasts, which is why the lab saw "fp16 identical". WebGPU fp32 is exact; the costs are 155 vs 108 ms warm, 94.5 vs 47.4 MB download, and ~0.4 GB more GPU memory.
- **WebGPU fp16 for MODNet (with NCHW): fine.** IoU ≥ 0.9997. The mask is soft and gets blurred downstream.
- **WASM fp16 for both models: use it.** It matches fp32 so closely that the CPU EP evidently computes in fp32 from the fp16 weights. Half the download, the same look, +5 % time.

## MODNet WebGPU bug (onnxruntime-web 1.31.0-dev.20260914)

Bisection with `debug/` (every intermediate tensor exposed and fingerprinted against CPU):
- All tensors match until `Conv_304` (`hr_branch.conv_hr4x.0`: 3x3, pad 1, **99 input channels** from a 64+32+3 Concat, 128x128). Its output is wrong, and everything downstream diverges.
- `graphOptimizationLevel: 'disabled'` does not help. `preferredLayout: 'NCHW'` fixes it.

Minimal repro (`debug/conv_repro.py` + `debug/run_conv.mjs`): a single random Conv on `[1, Cin, 128, 128]` with 64 output channels.
- Correct for Cin = 3, 35, 96 and 100.
- Wrong for **Cin = 99** under NHWC (max |diff| 21).
- Correct for every Cin under NCHW.

This is worth an upstream issue on microsoft/onnxruntime (WebGPU EP, NHWC Conv). Re-check whenever transformers.js bumps ORT. DA-V2 has no such Conv and is correct either way; NCHW costs it ~20 % (130 vs 109 ms), so set the layout per model.

## WebGPU → WASM fallback: the promise-chain trap

transformers.js 4.3.2 (`transformers.web.js` ~l.8703-8718) runs every session creation as `webInitChain = webInitChain.then(load)` and every inference as `webInferenceChain = webInferenceChain.then(run)`. Neither chain has a rejection handler. Tested with `fallback.html` / `debug/run_fallback.mjs`:
- After a forced WebGPU session-creation failure, creating a **WASM** session fails with the same WebGPU error.
- After a forced WebGPU inference failure, creating a WASM session succeeds, but running it fails with the old error.

Consequences:
- The spec's "try/catch, then fall back to WASM" cannot happen in the same worker. On any failure, **terminate the signals worker and start a fresh one** with `device: 'wasm'`. A fresh realm gets fresh chains.
- The same applies to any later inference error, such as an OOM on one photo: the worker is poisoned until replaced.
- Worth an upstream issue on huggingface/transformers.js.
- In the spike, one failed 1036 run would also have failed the remaining 518 exports. None failed here.

## Network hosts and CSP

Every request in every run was logged at context level (`requestfinished` / `requestfailed`). Hosts seen:
- `self`.
- `blob:`: the ORT `.mjs` factory, which transformers.js re-hosts as a blob URL.
- `huggingface.co`: a 307 to `/api/resolve-cache/...` for `config.json`, and a 302 for each `.onnx`.
- `us.aws.cdn.hf.co`: the Xet bridge, which serves a 206 range probe and then the 200 body. Only the 200 is counted in the sizes.

Nothing came from jsdelivr.

The production build with the exact CSP from foundation.md §6 (`dist/`, `vite preview`, `CSP=1`) ran WebGPU fp16 depth, WASM q8 depth and WebGPU-NCHW fp16 MODNet. It logged **zero** `securitypolicyviolation` events and no console errors. Two parts of the CSP are needed:
- `https://*.hf.co`: the CDN host is region-specific (`us.aws.cdn.hf.co` here, likely an `eu` host elsewhere), so keep the wildcard.
- `blob:` in `script-src`: needed for the ORT factory.

Not covered here:
- The spec's module worker: the spike runs on the main thread. So `worker-src` and violations raised in worker scope are untested.
- A CSP run with cross-origin isolation, where ORT's thread workers would run.

M1's e2e test should cover both.

## WASM threading

ORT uses threads only when the page is cross-origin isolated (COOP `same-origin` + COEP). GitHub Pages cannot send those headers, so on Pages the WASM fallback runs **single-threaded**: depth 2.8 s instead of 0.86 s, MODNet 0.77 s instead of 0.24 s (fp16).

With `COEP: credentialless`, the Hugging Face downloads still work (tested with `COI=1`; 4 threads confirmed). M1 options:
- Accept single-thread: warm compute ~4 s, still under the 6 s target.
- Add a COI service worker (e.g. coi-serviceworker), which is more moving parts.

I recommend single-thread for v0.

## API gotchas (transformers.js 4.3.2)

1. **wasmPaths defaults to jsdelivr at import time** (`ort-wasm-simd-threaded.asyncify.{mjs,wasm}` from `cdn.jsdelivr.net/npm/onnxruntime-web@<ver>`). Override it after the import and before the first `from_pretrained`.
   - `env.backends.onnx` is a shallow copy of `ort.env`, but `.wasm` is the same object, so `env.backends.onnx.wasm.wasmPaths = {...}` does reach ORT.
   - Give an object with **both** `mjs` and `wasm`. Only then does transformers.js pre-fetch them and cache the binary.
2. The **asyncify** build is the one used, on WebGPU too. `scripts/copy-ort.mjs` copies only those two files.
   - Vite also emits its own hashed copy of the `.wasm` into `dist/assets/`, because ORT references it via `new URL(..., import.meta.url)`.
   - In M1, point `wasmPaths` at Vite's copy instead of copying: `import ortWasm from 'onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url'`, and the same for `.mjs`. That ships one copy with a hashed name.
3. `session_options.executionProviders` passed to `from_pretrained` **replaces** the device's default list (`??=`), so `[{ name: 'webgpu', preferredLayout: 'NCHW' }]` works.
4. dtype names are `fp32`, `fp16`, `q8` (q8 = `model_quantized.onnx`). On WebGPU, `fp16` throws `The device (webgpu) does not support fp16` without `shader-f16`; check `adapter.features.has('shader-f16')` first. On WASM, fp16 needs no feature.
5. MODNet's input is `input` and its output `output`. DA-V2 takes `pixel_values` and returns `predicted_depth` `[1, H, W]` (no channel dim).
6. All session creations and runs are serialised on two module-level promise chains with no catch. So depth and mask cannot run in parallel, and **one failure poisons the realm** (see the fallback section).
7. Download progress: `progress_callback` gives `{status, file, loaded, total}` per file. For `.onnx` files `total` is correct (from the Xet range probe).
8. The Cache API cache is named `transformers-cache`. `caches.delete('transformers-cache')` gives a true cold start.
9. MODNet's `config.json` sets `transformers.js_config.dtype: fp32`; pass `dtype` explicitly.
10. Vite: exclude `@huggingface/transformers` and `onnxruntime-web` from `optimizeDeps`.
11. `env.backends.onnx.wasm.numThreads` is undefined until ORT initialises. Read it after the first `from_pretrained`.

## Code M1 should reuse

- `src/imageops.ts`: pure functions, easy to unit test.
  - `resizeRgb`: Pillow-style antialiased bicubic/bilinear with 8-bit rounding per pass. It is not bit-exact (one level on ~1e-4 of bicubic values).
  - `toNchw`, `bilinear` (half-pixel, equals cv2 INTER_LINEAR), `percentile` (numpy linear), `normaliseDepth`, `toU16` / `toU8`.
  - `decodeCrop` is a spike shortcut. The app should follow signals.md §1.1.
- Loading, from `src/spike.ts` (to run inside the signals worker):

```ts
const tf = await import('@huggingface/transformers');
tf.env.allowLocalModels = false;
tf.env.backends.onnx.wasm!.wasmPaths = { mjs: ortMjsUrl, wasm: ortWasmUrl };   // own origin (Vite ?url imports)
const depth = await tf.AutoModel.from_pretrained('onnx-community/depth-anything-v2-small', {
  revision: '4472b7362082ad9968fee890ca0f1e5aca36b93d',
  device: 'webgpu', dtype: 'fp32',            // WebGPU fp16 fragments topo; WASM worker: device 'wasm', dtype 'fp16'
  progress_callback: (p) => { if (p.status === 'progress') report(p.file, p.loaded, p.total); },
});
const mask = await tf.AutoModel.from_pretrained('Xenova/modnet', {
  revision: 'fa2fa546052fba4c08921230a26cc69a333fca12',
  device: 'webgpu', dtype: hasF16 ? 'fp16' : 'fp32',                          // WASM worker: dtype 'fp16' (never q8)
  session_options: { executionProviders: [{ name: 'webgpu', preferredLayout: 'NCHW' }] },  // ORT NHWC Conv bug
});
const x = new tf.Tensor('float32', toNchw(resizeRgb(crop, 518, 518, 'bicubic'), IMAGENET_MEAN, IMAGENET_STD), [1, 3, 518, 518]);
const { predicted_depth } = await depth({ pixel_values: x });   // float32 [1, 518, 518]
const m = await mask({ input: maskTensor });                      // m.output float32 [1, 1, 512, 512]
// Any rejection above: terminate this worker and start a fresh one with the WASM config.
```

- `ref.py` as the model for the `?dev=signals` comparison (r over the whole crop and inside the mask, IoU at 0.5, preprocessing gate). Add a rendered effect tile, not just numbers.
- The `scripts/run.mjs` pattern for the e2e "no other hosts" test: context-level `requestfinished` + `requestfailed`, hosts taken from URLs.

## Proposed spec changes (signals.md / foundation.md)

1. **signals.md §1.3: drop the two-scale pass.** Use 518 everywhere, with no merge code.
2. **signals.md §1.3-1.4: name the exact filters.** Depth uses Pillow-style antialiased **bicubic** (a = -0.5). MODNet uses Pillow-style antialiased **bilinear**: its `preprocessor_config.json` has `resample: 2`, and the spec currently names no filter.
3. **signals.md §2 Backend, dtypes:**
   - WebGPU: DA-V2 **fp32** (fp16 passes r but fragments topo; parent to confirm). MODNet fp16 if `shader-f16` is available, else fp32, with **`preferredLayout: 'NCHW'` for MODNet only**.
   - WASM fallback: **fp16 weights for both models.**
   - **No q8 anywhere.** Remove "q8 weights" from §2, and the "a bit lower on WASM q8" expectation from §4.
   - The fallback test should also cover "fp16 unsupported on WebGPU → fp32".
4. **signals.md §2 Backend, fallback mechanism:** do the fallback **by recreating the worker**, never by try/catch inside the same worker; transformers.js's promise chains stay rejected. The same goes for any inference error (OOM, etc.): replace the worker before the next `compute()`.
5. **signals.md §2 / foundation.md: WASM is single-threaded on GitHub Pages** (no COOP/COEP). Budget ~4 s warm for the fallback, or decide on a COI service worker.
6. **signals.md §2 Loading: pins and ORT files.** Pin `@huggingface/transformers` 4.3.2 (ORT 1.31.0-dev.20260914) and the two model revisions above. Ship only the ORT `asyncify` files, via Vite `?url` imports.
7. **signals.md §4 dev-page expectations:** r ≥ 0.98 is far too loose, and r alone cannot catch the q8/fp16 damage.
   - Require depth r ≥ 0.9999 inside the mask and mask IoU ≥ 0.99.
   - Show the fixture and the live result **rendered through topo mono side by side**, because the damage is visible but not captured by simple scalars.
   - Generate fixtures from the browser's own 1024 crop (Chrome and Pillow decode differently).
8. **foundation.md §6 CSP:** confirmed sufficient as written. Record the CDN host seen (`us.aws.cdn.hf.co`) so nobody narrows `*.hf.co`. M1's e2e must also cover the worker and worker-src.
9. **signals.md §2 Memory: record the measured 518 numbers** (M3, per model): WebGPU fp32 depth ~0.67 GB GPU + 0.85 GB renderer, MODNet fp16 ~0.3 + 0.3 GB. State whether the 1.5 GB target is per process or total; with fp32 depth, the app likely exceeds 1.5 GB in total.

## Not covered / M1 follow-ups

- Phones (iPhone Safari, Android Chrome): this needs HTTPS hosting. The same page and runner work against a hosted URL.
- Safari and Firefox desktop were not run (Playwright's WebKit and Firefox have no WebGPU in this setup).
- The EXIF-orientation test with a rotated photo (spec §1.1).
- The signals worker, both models loaded together, and a CSP run inside a worker with cross-origin isolation.
- Upstream issues to file: ORT WebGPU NHWC Conv with Cin = 99, and transformers.js's rejected promise chains.

## Reproduce

```bash
cd spikes/browser-models && npm install && npm run copy-ort
npx vite                                                              # dev server on :5199 (COI=1 for cross-origin isolation)
node scripts/run.mjs http://localhost:5199/ full results/full.json    # also: nchw, wasmfp16, mem; coi and coifp16 need COI=1
CSP=1 npm run build && npx vite preview                               # :5198 with the production CSP
node scripts/run.mjs http://localhost:5198/ csp results/csp.json
HF_HUB_DISABLE_XET=1 uv run --project ../../explore python ref.py     # parity gates, exit code
uv run --project ../../explore python compare_scales.py               # 518 vs 1036
uv run --project ../../explore python render_q8.py                    # dtype renders through appref (--wobble for metric a)
uv run --project ../../explore python decode_check.py                 # Chrome vs Pillow decode
node debug/run_fallback.mjs                                           # promise-chain poisoning
uv run --project ../../explore --with onnx python debug/conv_repro.py make && node debug/run_conv.mjs && uv run --project ../../explore --with onnx python debug/conv_repro.py compare
python3 scripts/tables.py                                             # markdown tables from results/
```

Git hygiene for M1: ignore `models/`, `out/`, `results/*.png`, `public/ort/`, `dist/` and `node_modules/`. These hold ONNX files and bulky exports of the PD/CC0 test portraits.
