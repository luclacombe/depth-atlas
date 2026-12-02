# signals/: a photo in, model outputs out

Spec: [docs/spec/signals.md](../../../docs/spec/signals.md) (v0) and [docs/spec/engine.md](../../../docs/spec/engine.md) section 3 (M5). Python twin: `explore/appref/signals_onnx.py`, which wrote the fixtures and the unit test vectors in `testdata/`.

## How it fits together

```mermaid
flowchart LR
  P[photo + crop] --> F[index.ts facade<br/>main thread: decode, crop]
  S[(ModelStore<br/>Cache API)] -->|model bytes, transferred| F
  F -->|load, run| MW[main worker<br/>depth, MODNet, TEED, DINOv2]
  F -->|load, run| OW[object worker<br/>BiRefNet only]
  MW -->|outputs, transferred| F
  OW -->|outputs, transferred| F
```

| File | What it does |
|---|---|
| `index.ts` | The `SignalsApi` facade: decode, crop, `run(task)`, `compute()` (v0, now crop + depth + person mask). Picks each task's model variant for the backend, reads it from the store (downloading a web-default model first), and manages the two workers, their sessions and the WebGPU fallbacks |
| `worker.ts` | One worker on one backend: ONNX Runtime sessions created from the bytes it is sent, and model runs. The facade starts it twice, as the main and the object worker |
| `tasks.ts` | The task table: input and output names, pre- and postprocessing, session options per task |
| `imageops.ts` | The pure image maths (Pillow-style resizes, normalisation, the edge stretch, sigmoid, CLS drop), unit tested against `testdata/` |
| `protocol.ts` | The messages between the facade and a worker |
| `allowlist.ts` | The workers' fetch allowlist: the app's own origin only (a `<meta>` CSP does not reach a worker) |

Why ONNX Runtime directly (engine.md 3.2): v0 used transformers.js only to load two models; preprocessing was already ours. One loader for five models is less code than a library plus a loader, and model files now come from our own store. The worker bundle went from 590 kB to 123 kB (gzip 167 kB to 40 kB).

## Tasks

Every export takes and returns float32, the fp16 files included (checked with onnxruntime on each file's graph). So there is no float16 conversion; the worker rejects any other output type with a clear error.

| Task | Model, variant per backend | Input, output | Pre | Post |
|---|---|---|---|---|
| `depth` | DA-V2 Small; WebGPU fp32, WASM fp16 | `pixel_values` [1,3,518,518] f32, `predicted_depth` [1,518,518] f32 | 518, Pillow bicubic, ImageNet | bilinear to 1024, p1..p99.5 |
| `mask-person` | MODNet; WebGPU fp16 with `shader-f16` else fp32, WASM fp16; WebGPU `preferredLayout: 'NCHW'` | `input` [1,3,512,512] f32, `output` [1,1,512,512] f32 | short side 512, Pillow bilinear, mean/std 0.5 | bilinear to 1024, clamp |
| `mask-object` | BiRefNet_lite; WebGPU 1024 export fp16 (needs `shader-f16`), WASM 512 export fp16 | `input_image` [1,3,S,S] f32, `output_image` [1,1,S,S] f32, **logits** in both exports | 1024: the crop as is; 512: Pillow bilinear; ImageNet | sigmoid, bilinear to 1024, clamp |
| `edges` | TEED fp32, one file for both | `image` [1,3,1024,1024] f32, `edges` [1,1,1024,1024] f32 (already a sigmoid, floor about 0.44) | the crop as is, BGR, 0..255 minus (104.007, 116.669, 122.679) | p50..p99.5 stretch |
| `features` | DINOv2-small; WebGPU fp16 with `shader-f16` else fp32, WASM fp16 | `pixel_values` [1,3,518,518] f32, `last_hidden_state` [1,1370,384] f32 | as depth | CLS token dropped: 37 x 37 x 384 |

## Loading, sessions, fallback (engine.md 3.3)

- **Bytes from the facade.** `run(task)` reads the variant from the store and transfers the buffer to the worker (`read` returns a fresh buffer). A missing web-default model is downloaded first, with progress; a missing web-optional one (DINOv2, BiRefNet, including the 512 fallback) rejects with `ModelNotInstalled { model, bytes }` and downloads nothing, unless a download the user started is already running, which it waits for.
- **One job at a time per worker.** The facade queues each worker's jobs (load if needed, then run), so its view of the loaded sessions is always exact; downloads happen outside the queue.
- **Session policy, main worker.** Depth and MODNet stay; TEED and DINOv2 evict each other (the most recently used stays). The contract has no subject mode, so the mask tasks stand in for it: `mask-object` releases MODNet, the object worker is terminated right after each `mask-object` run (a result, a failure or an abort; queued jobs finish first), because BiRefNet needs 3.2 to 4.7 GB of GPU memory and ONNX Runtime never gives it back otherwise.
- **Fallback.** Any WebGPU failure in the main worker replaces it with a WASM worker for the rest of the session, which loads only the sessions the failing call needs (others load when next used). The object worker starts on the detected backend, whatever happened to the main worker (WASM if the adapter lacks `shader-f16`); its WebGPU failure moves only itself to the 512 export on WASM. A WASM failure reaches the caller as `ModelLoadFailed` or `OutOfMemory`, and the next call gets a fresh worker.
- **Cancellation.** A caller's `AbortSignal` detaches that caller only (`Cancelled` at once): a download goes on and is stored, a session load already started finishes (the session stays), a run already started finishes, and a queued job that has not started is skipped. `run()` copies the image when called.
- **Debug.** `createSignalsApi({ failWebGPU })`: `'load'` and `'infer'` fail the main worker on WebGPU, `'object'` the object worker. `?dev=signals&fail=load|infer|object` passes them.

## Measured

M3 MacBook, Chrome, headless, `npm run test:real` (adapter with `shader-f16`), 2026-11-30. Fixtures from `public/fixtures/`, references from `testdata/` and `core/fixtures.ts`.

**Dev page metrics** (`?dev=signals`, engine.md 3.6):

| Task | Fixture | WebGPU | WASM | Gate |
|---|---|---|---|---|
| `compute()` depth r / mask IoU | a, b | 0.99999999 / 0.99997 | 0.999996 / 0.99999 | r >= 0.9999, IoU >= 0.99 |
| `edges` r | c, a | 0.999995, 0.999997 | 0.999995, 0.999997 | 0.999 |
| `features` r | c, a | 0.99959, 0.99839 | 0.99995, 0.99985 | **0.998** (spec 0.999) |
| `mask-object` IoU | c | 0.9693 (1024) | 0.9787 (512, ungated) | **0.96** (spec 0.98) |

Two gates are lower than engine.md 3.6. DINOv2 fp16 on WebGPU reaches 0.9984 on fixture a (fp16 accumulation; WASM is above 0.999). BiRefNet 1024 on WebGPU reaches 0.969 on fixture c: the silhouette is the same as the reference, the disagreement is one out-of-focus patch where the model is unsure (the `NCHW` layout gives the same number).

**Timings** (ms, warm unless marked; load is session creation from stored bytes):

| Task | WebGPU load / run | WASM load / run |
|---|---|---|
| `depth` (with `compute()`) | 631 / 160-260 | 640-780 / 2950-3100 |
| `mask-person` | 62 / 77-92 | 58 / 800 |
| `edges` | 315-375 / 125-270 | 350 / 760-1290 |
| `features` | 224-240 / 90-140 | 370 / 2440-2580 |
| `mask-object` | 2750-3340 / 1900-3500 | 3670-5030 / 4900-6700 |

A forced BiRefNet WebGPU failure (`failWebGPU: 'object'`) leaves depth on WebGPU and runs the 512 export on WASM. Forced main worker failures (`&fail=load`, `&fail=infer`) recover on WASM with the same metrics as a WASM run.

**Memory** (engine.md 3.3 decision rule; peak macOS `footprint`, MB; a new browser per state, fixture c, models already stored; 6 runs each, the real test runs included):

| State | WebGPU: GPU process / renderer | WASM: GPU process / renderer |
|---|---|---|
| person mode, features look (depth, MODNet, DINOv2) | 820-850 / 550-640 | 157-172 / 655-725 |
| object mode, features look (depth, BiRefNet, DINOv2) | **3820-6090** / 1190-1250 | 157-160 / **2700-2730** |
| BiRefNet alone | **3200-4740** / 720 | 156 / **2220** |

Person mode is under 1.5 GB per process on both backends, so the rule needs no step there. Object mode is over on both, and BiRefNet alone is over: moving DINOv2 to its own worker (step 1) and releasing depth (step 2) would remove at most about 0.7 GB from a state whose single model already exceeds the limit, so neither step is applied (they cannot bring every state under it). Tried without success: ORT's `storageBufferCacheMode` (`lazyRelease` 4.3 GB, `simple` 7.2 GB, `disabled` fails with a destroyed buffer), and the 512 export on WebGPU (1.5 GB GPU and 2.5 GB renderer alone, IoU 0.979). The spec has to decide object mode's limit; the real test gates person mode and reports object mode.

Not part of these numbers: in a new browser profile, V8's optimising compiler adds 0 to 2 GB to the renderer while it compiles ONNX Runtime's wasm (person mode on WebGPU read 550 to 2560 MB over six runs of one new profile, still rising after the last inference). With `--js-flags=--liftoff-only` the same runs stay at 600 to 625 MB, and a profile with a code cache stays at 550 to 600 MB. It does not depend on which sessions are loaded, so the rule cannot change it; the real test measures with Liftoff only and waits for the previous browser's processes to exit (they take over 20 s after a download). Each worker compiles the module on its own, so sharing one compiled `WebAssembly.Module` between the workers might lower it; not tried.

**Bundle** (`vite build`): signals worker 590 kB (gzip 167 kB) with transformers.js, 123 kB (gzip 40 kB) now. The main bundle grew from 434 kB to 452 kB (gzip 136 kB to 142 kB): the model store and catalogue now load on the main thread. `dist/` total 28.3 MB to 27.9 MB.
