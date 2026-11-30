# Signals (photo in, RawSignals out)

Owns `app/src/signals/` and its tests. Implements `SignalsApi` from [README.md](README.md#3-contracts-the-only-shared-code). Built by the main session's M1 walking skeleton (reusing `spikes/browser-models/`, see its `REPORT.md` "Code M1 should reuse"), hardened during M2. M0 settled the model choices below; evidence in `research/M0.md` and `spikes/browser-models/REPORT.md`. Does not touch rendering or UI; exposes progress so the UI can show it.

After v0 (2026-11-30): [engine.md](engine.md) section 3 replaces transformers.js with ONNX Runtime directly, adds the tasks `mask-object` (BiRefNet_lite), `edges` (TEED) and `features` (DINOv2-small), and loads every model from the ModelStore (section 7). `compute()` and the v0 preprocessing below stay as they are.

## 1. Pipeline

1. **Decode**: read the size from an `<img>` (`naturalWidth/Height`, already EXIF-oriented), then `createImageBitmap(file, { imageOrientation: 'from-image', resizeWidth, resizeHeight, resizeQuality: 'high' })` so the long side is at most 2048 px. Decoding at the target size matters: a 48 MP phone photo decoded in full is about 190 MB. Accept whatever the browser can decode (Safari decodes HEIC natively); only if decoding fails, throw `UnsupportedFormat` with the list of types that work everywhere (JPEG, PNG, WebP). Check orientation once per browser with a rotated test photo.
2. **Crop + resize** the user's `CropBox` to 1024 x 1024 (`OffscreenCanvas`, `imageSmoothingQuality: 'high'`). The crop UI (see [ui.md](ui.md)) starts with a top-centred square of side `min(W, H)`.
3. **Depth**: Depth Anything V2 Small (`onnx-community/depth-anything-v2-small`), called through transformers.js `AutoModel` with **manual preprocessing**. The `depth-estimation` pipeline is not enough: it always resizes to 518 (keep aspect ratio), and its convenience `depth` output is a uint8 image.
   - Preprocess: resize the 1024 crop to 518 x 518 with **Pillow-style antialiased bicubic** (a = -0.5; what the HF processor does in Python; the spike's TS resampler matches it), RGB to 0..1, ImageNet mean/std `(0.485, 0.456, 0.406)` / `(0.229, 0.224, 0.225)`, NCHW float32. A plain (non-antialiased) cubic changes raw depth by up to 28% locally.
   - Read the float `predicted_depth` tensor and resize it to 1024 (bilinear). Never use the uint8 visualisation.
   - **518 only.** M0 tested a two-scale 518 + 1036 merge: the 1036 output is smoother, not sharper, costs 8-10x the time and 1.8-2.9 GB of GPU memory, and the render difference is not visible. No merge code.
   - Output is relative inverse depth (bigger = closer). Normalise over the crop: `(d - p1) / (p99.5 - p1)`, clamp 0..1.
4. **Mask**: MODNet (`Xenova/modnet`): resize so the shortest edge is 512 (multiple of 32) with **Pillow-style antialiased bilinear** (its `preprocessor_config.json` says `resample: 2`), normalise with mean/std `0.5`, run, upsample the alpha to 1024 bilinear, values 0..1.
5. Return `RawSignals` with `meta` (model ids, backend, total ms).

Steps 2-4 run in one module worker (`signals/worker.ts`); the main thread holds only the `SignalsApi` facade. The worker receives a **copy** of the bitmap (`createImageBitmap(bitmap)`), never the UI's own bitmap transferred (contract rule: copy, never transfer).

## 2. Runtime details

- **Weights per backend** (M0: "r looks fine" is not enough; the effects amplify local depth error, so every choice below was checked by rendering topo and moiré):

  | | WebGPU | WASM fallback |
  |---|---|---|
  | DA-V2 Small | **fp32** (`onnx/model.onnx`, 94.5 MB). fp16 runs in half precision on the GPU and fragments topo contours on the face. | **fp16** (`onnx/model_fp16.onnx`, 47 MB). The CPU path upcasts, so output equals fp32. |
  | MODNet | fp16 if `shader-f16`, else fp32, **always with `preferredLayout: 'NCHW'`** (the default NHWC layout hits an onnxruntime-web WebGPU Conv bug: IoU 0.64-0.80). | **fp16** (13 MB), equals fp32. |

  **No q8 for either model**: quantised depth speckles moiré and shatters topo; quantised MODNet loses hair or whole faces on some photos.
- **Backend choice and fallback**: if `navigator.gpu` gives an adapter, start the worker in WebGPU mode. On any failure (session creation, first inference, out of memory), **terminate the worker and start a new one in WASM mode**, then retry. Never retry inside the same worker: transformers.js chains session work on promises, and after one WebGPU rejection a WASM session in the same realm fails too (verified in the spike). The same applies to any later inference error: replace the worker before the next `compute()`. Set `backend: 'wasm'` so the UI can say "slower mode".
- **WASM is single-threaded on GitHub Pages** (no COOP/COEP headers, so no cross-origin isolation): about 2.8 s depth + 0.8 s mask. Accepted for v0 (warm `compute()` ~4 s); a COI service worker could make it ~1 s later.
- **Loading**: transformers.js is imported dynamically on first `compute()` (keeps the start screen light). Pins: `@huggingface/transformers` **4.3.2** (bundles onnxruntime-web 1.31.0-dev.20260914), `onnx-community/depth-anything-v2-small@4472b7362082ad9968fee890ca0f1e5aca36b93d`, `Xenova/modnet@fa2fa546052fba4c08921230a26cc69a333fca12`. Rely on transformers.js browser caching. Ship only ORT's `asyncify` wasm + `.mjs`, imported with Vite `?url`, and point `env.backends.onnx.wasm.wasmPaths` at them. Forward download progress as `Progress { stage: 'download', model, loaded, total }`. Cold download at 50 Mbit/s: ~19 s (WebGPU set), ~12 s (WASM set).
- Keep one loaded model per kind for the session; `compute()` can be called again for a new crop without reloading.
- Memory: release tensors after use (`tensor.dispose()`). Measured at 518 on an M3 (per model): WebGPU fp32 depth ~0.67 GB GPU process + 0.85 GB renderer, MODNet fp16 ~0.3 + 0.3 GB. Budget: under 1.5 GB **per browser process** on desktop. Phones: measured in M1 on the deployed site; if a phone fails, it falls back to WASM, and if that fails too, show a clear error.
- Errors are typed: `UnsupportedFormat`, `ModelLoadFailed` (with retry), `OutOfMemory`, `Cancelled`. `compute()` takes an optional `AbortSignal`; on abort it rejects with `Cancelled` as soon as the current inference step returns.

## 3. Licences (record in README)

| Model | Licence | Source |
|---|---|---|
| Depth Anything V2 Small | Apache-2.0 | onnx-community/depth-anything-v2-small |
| MODNet | Apache-2.0 | Xenova/modnet |

M3: checked on the model cards at the pinned revisions: both say `license: apache-2.0`, as do the upstream `depth-anything/Depth-Anything-V2-Small` card and the `ZHKKKe/MODNet` repository. The built site lists both in `licences.txt` (foundation.md §3).

Do not add any model with a non-commercial licence (DA-V2 Base/Large, RMBG-2.0, face-parsing SegFormer, Depth Pro).

## 4. Tests

- Unit (Vitest): depth normalisation, the Pillow-style resamplers and preprocessing against small arrays exported from `explore/appref/signals_onnx.py` (`preprocess_depth`, MODNet preprocessing).
- A dev page `?dev=signals`: drop a photo or pick a fixture, run the pipeline, show depth and mask with timings and backend. For a fixture it runs on the fixture's lossless `image.png` (so browser and Python see identical pixels; JPEG decoders differ by a level) and shows: depth Pearson r inside the mask vs `depth.u16` (require **>= 0.9999**), mask IoU at 0.5 vs `mask.u8` (require **>= 0.99**), and the fixture and live result **rendered as topo mono side by side**, because r alone missed the fp16/q8 damage. Not part of CI: GitHub runners have no GPU, and model downloads make CI slow and flaky. M1: the side-by-side shows moiré sunset (the only shader so far); M2 switches it to topo mono. The page also works in production (drop a photo, numbers only: fixtures are dev-only), which makes it the on-device check for phones. URL options: `&fixture=a|b` (dev), `&backend=webgpu|wasm`, `&fail=load|infer` (forces a WebGPU failure to exercise the fallback). `npm run test:real` drives it in installed Chrome with WebGPU (not CI).

## 5. Acceptance

- [ ] `SignalsApi` implemented with the exact contract types.
- [ ] Warm `compute()` < 6 s at 1024 on an M-series laptop (WebGPU); cold start including downloads < 60 s at 50 Mbit/s.
- [ ] WebGPU failure recreates the worker in WASM mode (tested by forcing an error), flagged in `meta.backend`.
- [ ] Works on one iPhone (Safari) and one Android phone (Chrome) on the deployed site (the spike page could not test phones: WebGPU needs HTTPS). Desktop Safari and Firefox checked by hand.
- [x] EXIF orientation verified with a rotated test photo. M3: `tests/e2e/exif.spec.ts` (Chromium) builds a quadrant JPEG in the page with an EXIF orientation tag (none, 6, 8; and 6 at 3000 x 1600, which also resizes) and checks that `decode()` returns upright pixels at the displayed width / height (6 at 3000 x 1600: 1092 x 2048). It passed with no change to `decode()`. Safari and Firefox: by hand.
- [x] Progress events for every download and stage; cancellation works. `app/src/signals/worker.ts` sends them, `app/src/ui/state.test.ts` covers how the processing screen takes them, and `app/tests/prod/csp.spec.ts` ("Cancel during the model download") cancels mid-download.
- [ ] Dev page numbers meet the expectations above on both fixtures.
- [x] No network requests except to `self` and the Hugging Face hosts. `app/src/signals/allowlist.test.ts` (the worker's fetch allowlist) and `app/tests/prod/csp.spec.ts` (CSP and every request of a real model run), plus `app/tests/e2e/app.spec.ts` (no foreign hosts).
- [ ] `signals/README.md`: how it works, budgets measured, known limits.
