# Engine after v0 (M5 to M8)

Status: spec, 2026-11-30. Everything after v0 that is not screen design: subject modes, new signals, the field groups that new looks read, the engine that ties them together, the param metadata contract, the model library, and the build plan. The look catalogue itself (formulas, params, presets, parity) is in [looks.md](looks.md); the local package and CLI in [local.md](local.md). Screens belong to the UX session ([ui.md](ui.md)); their answers to the engine's questions are under [UX decisions](#ux-decisions).

Decided by the owner (ORCHESTRATION.md, 2026-11-30) and not reopened here: subject modes Person (MODNet) and Whole scene now, Object as an optional download (BiRefNet_lite, 1024 WebGPU export mirrored to a project-controlled Hugging Face repo, 512 export as the WASM fallback); DINOv2-small (not DINOv3); normals derived from depth on the web; TEED ink looks; no non-commercial models; the hosted site offers optional downloads; the local package needs Node 22+ and Chrome or Edge.

The rule for every choice below: **well engineered, not over engineered.** An abstraction is here because it has two real users or a need this roadmap names; each section says which.

## 1. The picture

```mermaid
flowchart LR
  F[photo + crop] --> SW
  subgraph SW[signals worker: ONNX Runtime]
    D[depth: DA-V2 Small]
    M[mask: MODNet, or BiRefNet_lite in its own worker]
    E[edges: TEED, lazy]
    X[features: DINOv2-small, lazy]
  end
  MS[(ModelStore<br/>Cache API)] -->|model bytes| SW
  SW -->|model outputs, cached per photo| EN[engine]
  EN -->|signals| DW
  subgraph DW[derive worker]
    B[base fields T0 to T3]
    G[field groups, lazy:<br/>relief, tone, fourier, edges, dino]
  end
  DW -->|textures| R[WebGL2 renderer]
  L[look + params] --> R
  R --> P[preview, avatar rail, export]
```

What changes against v0, in one line each:

1. **Subject mode** picks where the mask comes from: a model (Person, Object) or nothing (Whole scene, mask = 1). Section 2.
2. **Signals are tasks.** The signals worker runs one model per task (`depth`, `mask-person`, `mask-object`, `edges`, `features`) through ONNX Runtime directly, with model bytes from the ModelStore. transformers.js goes. Section 3.
3. **Fields come in groups.** The base fields are computed for every photo, as in v0, plus one small texture. Five field groups are computed only when a look first needs them. Section 4.
4. **The engine** is a small module between the UI and the two workers: one photo's state, the subject mode, and `prepare(look)`. Section 5.
5. **Looks carry their own needs and control priorities as data**, so the UI builds controls for 29 looks with no per-look code. Section 6.
6. **Models are catalogue data** with a store on the Cache API: download with progress, size, delete, states, licence per model. Section 7.

Two rules that hold everywhere and make the system easy to reason about:

- **Params never trigger CPU work.** Every model run and every derive step is per photo (and per subject mode) and takes no params. A slider only re-runs a shader, so it is always instant. When a lab look has a knob that would need CPU work (the Fourier band, the DINO grid size), the spec either precomputes a few choices or fixes the knob. This is why some lab constants are not sliders.
- **A look's needs are static.** A look declares the field groups it reads once, in data; they never depend on its params. That keeps `prepare(look)` and download prompts predictable, and it is the reason "relief" is its own look and not a style of Depth.

## 2. Subject modes

| Mode | Mask comes from | Model download | Time (M3, warm) | Good for |
|---|---|---|---|---|
| `person` (default) | MODNet, as v0 | 13.0 MB, with the default set | 0.07 s WebGPU / 0.77 s WASM | portraits |
| `scene` | nothing: mask = 1 everywhere | none | 0 | landscapes, anything without one subject |
| `object` | BiRefNet_lite: 1024 export on WebGPU, 512 export on WASM | 114.8 MB (WebGPU) or 98.5 MB (WASM), optional | 1.8 s WebGPU / 4.7 s WASM | animals, objects, buildings, plants |

Numbers: [research/M4-effects-models.md](../../research/M4-effects-models.md) C1. MB = 10^6 bytes.

### 2.1 How the mode flows

1. The engine gets the mode with the photo (`setPhoto(..., subject)`) or later (`setSubject(subject)`).
2. Person and object: the engine asks the signals worker for `mask-person` or `mask-object`, once per photo; the result is cached. Scene: the engine builds `Float32Array(N * N).fill(1)` and runs no model.
3. The mask goes into `RawSignals.mask` (`meta.maskModel` names the model, or `'none'` for scene) and `renderer.setSignals(raw)` derives the base fields. Nothing downstream knows the mode: derive already treats a mask of all ones correctly (the subject set is the whole frame, the background set is empty, so `eqBg = detBg = 0` and `lumBg = 0.5` by the existing background fallback in `render/derive.ts`). This is the cheapest correct design: **the mode is only a choice of mask.**
4. Every field group depends on the mask through `eq` or `mask`, except `edges`. Changing the mode therefore re-derives the base fields (0.9 s) and drops the derived groups; `prepare(look)` recomputes the ones the current look needs from the cached model outputs (no model re-runs).
5. `setPhoto` and `setSubject` resolve `{ subjectFound }`: false when the mask covers under 1% of the frame (derive's existing subject fallback, which then draws the whole frame). The UI can use it to suggest another mode (UX decision 4).

### 2.2 What each look does in each mode

Person and object behave the same; only the mask's source differs. All looks equalise depth (`eq`) over the subject set, which is the whole frame in scene mode. Three kinds of looks:

| Kind | Looks | Person / object | Scene (mask = 1) |
|---|---|---|---|
| Subject over a background | bands, topo, terrain, the shading family, normals, relief, the features family | the look inside the mask; outside it the background colour (bands and topo: plus scene lines) | the look fills the frame; background params do nothing and are hidden (`when` on the subject mode, section 6.2) |
| Mask as a weight | moiré (dims stripes outside: `bgDim`), depth subject style (`eq * mask`), dither (`t * mask`), ink (`mask + outside`), ink-topo (contours inside the mask, edges everywhere) | weaker outside the subject | full strength everywhere |
| Mask not used (only through `eq`) | depth scene style, fourier-rgb, fourier-swap, fourier-band | unchanged | only `eq` differs (equalised over the frame) |

The per-look `when` conditions are in [looks.md](looks.md). Known weak spots (M4 contact sheet): in scene mode bands turns a flat sky into one wide band; normals and shading looks on a sky are flat colour. Both are honest results of the maths, not bugs.

### 2.3 Caching per photo

| Item | Keyed by | Computed | Dropped when |
|---|---|---|---|
| Crop (1024 RGBA) and depth | photo | `setPhoto` | new photo or new crop |
| Person mask, object mask | photo, mode | first time the mode is used for the photo | new photo |
| TEED edges, DINO features (model outputs) | photo | first look that needs them | new photo |
| Base fields (T0 to T3, GPU) | photo, mode | `setPhoto`, `setSubject` | mode change, new photo |
| Field groups (GPU) | photo, mode | `prepare(look)` | mode change, new photo |
| ONNX sessions | model | first use | session policy (section 3.3) |
| Model files | model, variant | download | user deletes, or the browser evicts |

Model outputs are cached because they are the expensive part (seconds, plus a download) and small (4.2 MB per mask, 4.2 MB edges, 2.1 MB features). Derived fields are not cached per mode: re-deriving takes 0.9 s, while keeping three modes' textures would triple GPU memory for a rare toggle.

## 3. Signals: models in the worker

### 3.1 Tasks

One model per task in phase 1 (the catalogue, section 7, names it). Inputs are the 1024 crop; outputs are 1024 fields except `features`.

| Task | Model (catalogue id) | Preprocess | Output | WebGPU / WASM warm (M3) |
|---|---|---|---|---|
| `depth` | `da-v2-small` | as v0: 518, Pillow-style antialiased bicubic, ImageNet mean/std | as v0: bilinear to 1024, normalised p1..p99.5 | 0.16 s / 2.8 s |
| `mask-person` | `modnet` | as v0: short edge 512, antialiased bilinear, mean/std 0.5 | as v0: bilinear to 1024, clamp 0..1 | 0.07 s / 0.77 s |
| `mask-object` | `birefnet-lite` | variant input size (1024: the crop as is; 512: antialiased bilinear), ImageNet mean/std | sigmoid if the variant outputs logits (U3 checks each export against onnxruntime CPU and records `logits` in the task table), bilinear to 1024, clamp | 1.8 s / 4.7 s |
| `edges` | `teed` | 1024 as is, BGR, 0..255 minus `(104.007, 116.669, 122.679)` | stretch p50..p99.5 to 0..1 (this export's floor is about 0.44, not 0) | 0.11 s / 0.74 s |
| `features` | `dinov2-small` | same as depth: 518, antialiased bicubic, ImageNet mean/std (recomputed per call: a few ms, no extra worker state) | `last_hidden_state` without the CLS token: 37 x 37 x 384 | 0.09 s / 2.4 s |

Preprocessing references: `explore/m4_models.py` (`SPEC`, `preprocess`, `to_mask`) and `explore/m4_looks.py` (edge stretch). U3a adds them to `explore/appref/signals_onnx.py` (which already holds v0's two models), the Python twin the browser code is tested against (v0 pattern).

### 3.2 ONNX Runtime directly; transformers.js goes

v0 used transformers.js only to load two models (`AutoModel.from_pretrained`); preprocessing and postprocessing were already our own code. The M4 spike ran all five models through ONNX Runtime directly and matched onnxruntime CPU; whether transformers.js could load TEED and the BiRefNet exports was not tested (the M4 notes say its classes do not know them; not verified). The decision does not rest on that: one loader for five models is less code than a library plus a loader, so all five load through `onnxruntime-web` (`onnxruntime-web/webgpu`, the same pinned build, 1.31.0-dev.20260914, already a dependency), with `InferenceSession.create(bytes, options)`. The M4 spike ran both v0 models this way and matched onnxruntime CPU (DA-V2 Small r 1.0, MODNet IoU 0.997), so the switch is measured, not hoped. What it buys: one loader, model files under our own control (the ModelStore, section 7), and possibly a smaller worker bundle (not measured; U3 records the before and after sizes).

U3 records each export's input and output tensor types in the task table. A float16 output is converted to float32 with the bit-level helper from `spikes/m4-models/src/bench.ts` (`Float16Array` is not in every target browser). Session options per model stay in code next to the task table: MODNet on WebGPU keeps `preferredLayout: 'NCHW'` (v0 Conv bug); WASM single-threaded (`ort.env.wasm.numThreads = 1`, no COOP/COEP on Pages); `ort.env.wasm.wasmPaths` = our own copies of the asyncify `.mjs` and `.wasm` (as v0). Without transformers.js re-hosting the ORT factory as a blob, the CSP may drop `blob:` from `script-src`: U3 removes it if the `prod` Playwright project stays green.

### 3.3 Loading, sessions and fallback

- **Bytes come from the facade.** The main-thread facade (`signals/index.ts`) picks the variant for the worker's backend (`pickVariant`, section 7.1), reads the bytes from the ModelStore (downloading a `web-default` model first, with progress) and transfers them to the worker (`{ type: 'load', model, bytes }`; the facade created the buffer, so transferring it follows the copy-never-transfer rule). Workers never fetch models; the fetch allowlist (`signals/allowlist.ts`) shrinks to the app's own origin.
- **Two workers.** The *main* signals worker runs depth, MODNet, TEED and DINOv2, with v0's backend rule: on any WebGPU failure the facade terminates it, starts a WASM worker for the rest of the session (as v0, `signals/index.ts`), reloads the sessions it needs and retries. The *object* worker runs only `mask-object`: created when a photo needs an object mask, terminated as soon as that mask is computed (masks are cached per photo, so it runs once per photo; owner decision below). It tries the 1024 export on WebGPU; if that fails (or the adapter lacks `shader-f16`), it retries the 512 export on WASM in that worker only, so one optional model failing never demotes depth and MODNet. Why a separate worker: BiRefNet is the largest model (114.8 MB file), ONNX Runtime keeps its WebGPU buffer pool and WASM heap at their high-water mark after a session is released (`spikes/browser-models/REPORT.md`, memory section), and terminating a worker is the only way to give that memory back.
- **Session policy in the main worker.** Keep depth, MODNet (until the user leaves person mode) and the most recently used of TEED and DINOv2; loading the other releases it. v0 measured 0.67 + 0.85 GB (GPU process + renderer) for depth and 0.3 + 0.3 GB for MODNet on WebGPU; DINOv2's and BiRefNet's are not measured.
- **Memory decision rule for U3.** U3 measures, as M0 did (macOS `footprint` of Chrome's GPU and renderer processes, peak), four states: person mode with a features look, object mode with a features look, each on WebGPU and on WASM. The limit is the v0 rule: 1.5 GB per process. If a state exceeds it: (1) move `features` to the object-worker pattern too (its own worker, terminated after each run; features are cached per photo, so it runs once); (2) if still over, release the depth session after each photo's depth is computed (reloads from stored bytes in about 0.4 s on the next photo). U3 applies the first step that brings every state under the limit and records the numbers in `signals/README.md`. **Result (U3, 2026-11-30):** person mode is under the limit on both backends; object mode is not, because of BiRefNet alone (3.2 to 4.7 GB in the GPU process on WebGPU at 1024, 2.2 GB in the renderer on WASM at 512), which no step can fix and no smaller model of usable quality replaces. **Owner decision:** object mode is a desktop-only opt-in. The object worker ends after each mask, so the peak lasts the 2 to 7 s of the run; the UI offers object mode only where the primary pointer is fine (`(pointer: fine)`, so not on phones or tablets) and says in the download confirm that it needs a desktop.
- **Downloads and consent.** `run()` downloads a missing `web-default` model itself, with progress (as v0 does). A missing `web-optional` model (DINOv2, BiRefNet) is never downloaded by `run()`: it rejects with `ModelNotInstalled { model, bytes }`, and the UI downloads it through the store after the user agrees (UX decision 3). The 512 fallback is the same model entry, so it needs the same consent: if its file is absent, the object worker rejects with `ModelNotInstalled` for that variant (98.5 MB).
- **Cancellation.** A caller's `AbortSignal` only detaches that caller: its promise rejects with `Cancelled`, but a download keeps going and is stored (a re-crop at 90% of a 99 MB download does not start it again), and a model run already sent to a worker finishes (at most about 2 s) and its output is cached if the photo is still current, else dropped. Only the library's cancel button stops a download (`ModelStore.cancel`, section 7.2). A new photo stops nothing in flight; it only makes older results stale.
- **Errors** stay the v0 types (`ModelLoadFailed`, `OutOfMemory`, `Cancelled`) plus `ModelNotInstalled` (`core/signals-api.ts`); a lazy task that fails leaves the photo's other state intact.

### 3.4 Where each new signal runs, when, memory, and the fallback

| Signal | Runs in | Computed | Memory | Without WebGPU |
|---|---|---|---|---|
| Normals (from depth) | derive worker, base fields (as v0) | every photo | part of T2 (16.8 MB GPU) | same code (CPU) |
| FFT fields | derive worker (JS FFT) | first Fourier look per photo and mode | 33.6 MB GPU; about 150 MB transient in the worker (float64 complex arrays) | same code |
| Relief (depth detail + CLAHE) | derive worker | first relief look per photo and mode | 4.2 MB GPU | same code |
| TEED edges | signals worker (model), derive (upload) | first ink look per photo | model 0.2 MB; output 4.2 MB; 4.2 MB GPU | WASM, 0.74 s |
| DINOv2 features | signals worker (model), derive worker (reduction to colours) | model: first features look per photo; reduction: per photo and mode | model 44.4 MB file, session memory not measured; output 2.1 MB; 33.6 MB GPU | WASM fp16, 2.4 s |
| BiRefNet object mask | object worker (own, terminated after each mask) | object mode, once per photo | 114.8 MB file, session memory not measured | 512 export on WASM in the object worker, 4.7 s, 98.5 MB |

DINOv2 runs fp16 where it can (WebGPU with `shader-f16`, and WASM): fp16 on the GPU computes in half precision, but the colours are not sensitive to it (M4: r 0.9996 vs CPU, same PCA colours). This differs from depth, where half precision breaks topo lines.

### 3.5 Contract changes (`core/signals-api.ts`)

`compute()` stays exactly as v0 (the current UI uses it); it becomes crop + `run('depth')` + `run('mask-person')` inside the facade. Two methods are added for the engine:

```ts
export type Task = 'depth' | 'mask-person' | 'mask-object' | 'edges' | 'features';
export interface Features { grid: number; dims: number; data: Float32Array } // grid*grid*dims, row-major, CLS dropped
export interface TaskOutputs {
  depth: Float32Array; 'mask-person': Float32Array; 'mask-object': Float32Array; edges: Float32Array; features: Features;
}

export interface SignalsApi {
  decode(file: File): Promise<ImageBitmap>;                                           // v0
  compute(bitmap: ImageBitmap, crop: CropBox, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<RawSignals>; // v0
  /** M5: the user's square, resized to REF_SIZE, RGBA8 (as compute() does first). */
  crop(bitmap: ImageBitmap, crop: CropBox): Promise<Uint8ClampedArray>;
  /** M5: one model task on a REF_SIZE crop. Downloads a missing web-default model; a missing web-optional one rejects with ModelNotInstalled. */
  run<T extends Task>(task: T, image: Uint8ClampedArray, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<TaskOutputs[T]>;
}

export type Progress =
  | { stage: 'download'; model: string; loaded: number; total: number } // model: the catalogue label
  | { stage: 'depth' | 'mask' | 'edges' | 'features'; done: boolean }   // 'mask' covers both mask tasks
  | { stage: 'backend'; backend: 'webgpu' | 'wasm' };
```

`createSignalsApi(opts?: { store?: ModelStore })` takes the ModelStore (section 7); without one it uses the browser store (`models/index.ts` `defaultStore()`), so `main.tsx` keeps calling `createSignalsApi()` unchanged until M8. The `?dev=signals` page gains the three new tasks with the same kind of checks as v0 against fixture files (section 3.6).

### 3.6 Tests

- Unit (Vitest): each preprocess and postprocess against vectors exported from `explore/appref/signals_onnx.py` (v0 pattern); variant choice; the session policy (a fake worker records load and release order); fallback rebuilds only the needed sessions.
- `?dev=signals`, by hand on real GPUs (not CI: no GPU, no model downloads): v0 checks unchanged (depth r >= 0.9999, mask IoU >= 0.99) to prove the loader switch; new: TEED r >= 0.999 vs `edges.u8`, DINO features r >= 0.999 vs `features.f16`, BiRefNet 1024 IoU >= 0.98 vs fixture c's `mask-object.u8` (M4 measured 0.988 for WebGPU fp16 vs CPU); the 512 WASM variant's IoU against the same file is recorded, not gated (a different export at half the resolution; M4 saw it miss the lighthouse). `npm run test:real` drives it in installed Chrome.
- Memory: peak per process for each mode and for a features look, recorded in `signals/README.md` (a v0 acceptance item that was never written, done here).

## 4. Fields: derive on demand

### 4.1 Base fields

v0's T0 to T2 stay exactly as they are ([effects.md](effects.md) section 1). One texture is added because several new looks need two fields that derive already computes but never uploaded:

| Texture | Format | Channels | Used by |
|---|---|---|---|
| `T3` | RG32F (8.4 MB) | `lumN = clamp((lum - pct(lum, 2)) / (max(lum) - min(lum) + 1e-6))` over the whole image (the lab's `bayer_hd`); `ds` (subject-normalised depth, already in `Fields`) | dither; scan |

Derive time stays about 0.9 s. New percentile code uses selection instead of a full sort (13x faster at 1 M values, identical result: [spikes/m5-derive](../../spikes/m5-derive/README.md)); v0's existing percentiles may switch too, with the test that every v0 field is bit-identical before and after.

### 4.2 Field groups

Each group is a pure function in `render/fields/<group>.ts`, run in the derive worker on the five fields groups read (kept per photo and mode; the rest of `Fields` is dropped after packing) plus, for two groups, a model output. Each has a Python twin in `explore/appref/` and unit tests against vectors from it. The signature, so U4b and U4c can code against it before U4a lands (U4a creates the file):

```ts
// render/fields/types.ts
export type GroupFields = Pick<Fields, 'size' | 'lum' | 'eq' | 'mask' | 'nx' | 'ds'>; // Fields from render/derive.ts
export interface GroupTexture {
  name: 'uRelief' | 'uTone' | 'uEdges' | 'uF0' | 'uF1' | 'uD0' | 'uD1' | 'uBlocks';
  format: 'R32F' | 'RG32F' | 'RGBA32F';
  size: number;        // 1024, or 48 for uBlocks
  data: Float32Array;  // size * size * channels, row-major, channels interleaved
}
export type GroupFn<G extends FieldGroup> = (f: GroupFields, input: FieldInputs[G]) => GroupTexture[];
```

Every group follows derive's numeric rules ([effects.md](effects.md) section 1): a division whose divisor has `|d| < 1e-6` returns 0, so a flat field (p99.5 = 0, std = 0) gives zeros, never NaN; `std` is the population std.

| Group | Model input | Recipe (reference) | Textures | Time (Node V8, M3, measured) |
|---|---|---|---|---|
| `relief` | none | lab `relief_depth` (`explore/round2.py`): the normals (derived again from `ds`, as float32 like the base fields) are integrated with Frankot-Chellappa (`integrate_normals`: slopes `-nx / nz` and `-ny / nz` with `nz` clipped to 0.25..1, solved in Fourier space with the lab's `1e-9` and `Z[0, 0] = 0`, periodic; 3 FFTs) to a height `Z`; `det = Z - blur(Z, 10)` divided by its std over `mask > 0.5`, `d = clip(eq + 0.08 det)`, 16-bit CLAHE (clip 2.5, 8 x 8 tiles; uint16 by truncation, as the lab's `astype`). The clip matters: it changes the std the detail is divided by, so it shifts the whole field, not only the steep silhouettes (3 to 7% of the subject's pixels). Regression vs the lab: MAE 0.04 and 0.005/255 on fixtures a and b (looks.md 5) | `uRelief` R32F | under 0.23 s (the spike measured 227 ms for the lab version, CLAHE 79 ms of it; the port: 294 ms in Node V8 and 316 ms through the derive worker in headless Chromium, M3: over the budget) |
| `fourier` | none | lab `_phase_only`, `fourier_swap`, `fourier_bandpass`: phase-only reconstructions of `lum`, `eq`, `nx` (blur 1.3, divided by p99.5, clipped; the 0.55 gamma moves to the shader as a param), the swap (amplitude of `lum` with the phase of `eq`, scaled p1..p99.5, clipped 0..1), and three band-passes of `lum` (scaled `0.5 + r / (2 p99.5(abs r))`) at (f0, f1) = (0.0175, 0.035), (0.035, 0.07) (the lab's), (0.07, 0.14). M8 (U6): the spectrum for the field view, `s = log1p(abs(F(lum)))` shifted so the zero frequency is at the centre (`fftshift`), divided by `max(s)` | `uF0` RGBA32F (phase lum, phase eq, phase nx, swap), `uF1` RGBA32F (band low, mid, high, spectrum) | 571 ms |
| `tone` | none | lab `_clahe01(gaussian_filter(lum, 1.0))` (`explore/round3.py`, used by `moire4.engraved` and `topo_variants.engraving` through `lum01`): `tone = CLAHE16(clip(blur(lum, 1), 0, 1))` with clip 2.0, 8 x 8 tiles, uint16 by truncation, divided by 65535; second channel `blur(tone, 1)` (moiré engraved's line duty) | `uTone` RG32F (tone, blur(tone, 1)) | about 0.1 s (estimate: the spike's CLAHE 79 ms plus two σ 1 blurs) |
| `edges` | `edges` | none beyond the task's stretch: upload | `uEdges` R32F | (upload only) |
| `dino` | `features` | browser recipe from `explore/m4_looks.py` `dino_fields`: PCA over the subject's patches (patch mask = area-resized mask > 0.5; all patches if fewer than 7, or in scene mode) to 6 components; each component bicubic to 1024 (cv2 `INTER_CUBIC`), guided filter with `lum` (r 8, eps 1e-3, cv2 box filter with reflect-101 borders); each normalised by its p2..p98 over `mask > 0.5`, clipped 0..1 (lab `dino_rgb`). Plus: the unguided bicubic components 0 to 2, normalised the same way (`dino_texture`, the lab's `dino_rgb(raw=True)`), `blur(g0, 2)` (`dino_topo`), and components 3 to 5 area-resized to 48 x 48 with their mask (`dino_blocks`) | `uD0` RGBA32F (g0, g1, g2, blur(g0, 2)), `uD1` RGBA32F (r0, r1, r2, `blur(eq * mask, 1)` for dino-moire), `uBlocks` 48 x 48 RGBA32F (b3, b4, b5, block mask) | 712 ms (covariance 138, eigen 344; the spike left out the three extra normalisations, the 48 x 48 resize and one blur, each a few ms) |

Exactness choices, so the JS and the Python twin agree and the parity tests can stay tight:

- FFT: radix-2, float64 (as the M4 spike's bench), rows then columns; `numpy.fft` semantics, `fftfreq` layout. Where a spectrum value is exactly 0, its phase is 0 (numpy's `angle(0)`).
- PCA: covariance in float64 over the selected patches (the Python twin uses float64 `numpy.linalg.eigh` too, not the lab's float32 SVD), then a full symmetric eigendecomposition (Householder tridiagonalisation and implicit QL, the public-domain `tred2` / `tql2` from JAMA), not an iterative top-k method: components 3 to 5 have close eigenvalues, and an iterative solver would rotate them differently from numpy. **Sign rule**, in both JS and Python: flip each component so its largest-magnitude loading is positive (numpy's SVD sign is arbitrary, and a flipped sign flips a colour channel).
- cv2 resizes (`INTER_CUBIC` up, `INTER_AREA` down at a non-integer ratio, `INTER_NEAREST` up) and `cv2.blur` are ported exactly (separable weight tables, as v0's Gaussian blur ports scipy), with unit vectors from cv2.
- CLAHE: an exact port of OpenCV's 16-bit path (65536 bins, clip limit `max(int(2.5 * 16384 / 65536), 1)`, residual redistribution, rounding LUT, bilinear between tile centres), with vectors from cv2. The spike's timing version is not exact. The relief and tone groups share it. The 16-bit clip limit works out to 1 for both the relief's 2.5 and the tone's 2.0 (`int(2.0 * 16384 / 65536) = 0`, raised to 1), which the port must reproduce.

### 4.3 Renderer contract changes (`core/renderer.ts`)

```ts
export type FieldGroup = 'relief' | 'tone' | 'fourier' | 'edges' | 'dino';
export interface FieldInputs { relief: undefined; tone: undefined; fourier: undefined; edges: Float32Array; dino: Features }

export interface Renderer {
  /** Derive + upload the base fields (v0). Drops every field group. M5: resolves whether a subject was found. */
  setSignals(raw: RawSignals): Promise<{ subjectFound: boolean }>;
  /** M5: derive one field group for the current photo and mode (derive worker) and upload it. */
  addFields<G extends FieldGroup>(group: G, input: FieldInputs[G]): Promise<void>;
  hasFields(group: FieldGroup): boolean;
  /** Throws FieldsMissing if the look reads a group that was not added (M5). */
  render(look: LookId, params: Params): void;
  render2(a: Layer, b: Layer, blend: Blend): void;  // M8 (6.5)
  drawField(view: FieldView): boolean;              // M8 (4.4)
  fieldViews(): FieldView[];                        // M8 (4.4)
  toBitmap(size: number, layer?: 'a' | 'b'): Promise<ImageBitmap>; // M8: `layer` after render2
  exportPNG(size: number): Promise<Blob>;
  dispose(): void;
}
export class FieldsMissing extends Error {
  constructor(readonly look: LookId, readonly groups: FieldGroup[]) { super(`${look} needs ${groups.join(', ')}`); }
}
export type { EffectId } from './effects'; // kept: the v0 UI imports EffectId from here until M8
```

- Texture units are fixed by name: `uT0` to `uT3` on units 0 to 3, then `uRelief` 4, `uEdges` 5, `uF0` 6, `uF1` 7, `uD0` 8, `uD1` 9, `uBlocks` 10, `uTone` 11 (WebGL2 guarantees 16). `render()` binds only the look's groups (read from `LookInfo.fields`). The renderer also learns array uniforms (`vec4[8]` for palettes, looks.md 2.3). U4a builds both, so look units never touch `render/`.
- Group textures are created on first `addFields` and freed on `setSignals`. Context loss: the renderer restores the base textures from its packed copies (as v0) and drops every group; `hasFields` turns false and `render` throws `FieldsMissing`. Callers handle `FieldsMissing` one way everywhere: `prepare(look)`, then render, which recomputes the groups from cached model outputs in under 1 s. Keeping packed copies of the groups instead would hold up to 83.9 MB of CPU memory for a rare event.
- The derive worker keeps the current photo's `GroupFields` (21 MB); `setSignals` replaces them. A stale group result (an older photo or mode) is dropped by a generation counter.

GPU memory for fields: 58.7 MB base (T0 to T3) + 5.6 MB render target with mips, plus up to 83.9 MB of groups (relief 4.2, tone 8.4, edges 4.2, fourier 33.6, dino 33.6): at most about 148 MB (MB = 10^6 bytes).

M8 (U6) adds, each created on first use: a view target (`RGBA8`, 1024, with mips, 5.6 MB) and two layer targets for compose (`RGBA8`, 1024, 4.2 MB each): 14 MB.

Retained CPU memory (outside model sessions): the renderer's packed base copies 58.7 MB (v0 kept 50.3 MB for T0 to T2), the derive worker's `GroupFields` 21 MB, the engine's per-photo cache about 23 MB (crop, depth, up to two masks, edges 4.2 MB each, features 2.1 MB): about 103 MB, against about 50 MB in v0. The Fourier group adds about 150 MB transiently while it runs.

### 4.4 Field views (M8, unit U6; ui.md D1)

The editor's field tabs and the first-run screen show the fields a look is made from. A view is a fixed colour map of fields already on the GPU, so it costs one draw and no derive.

```ts
// core/renderer.ts
export const FIELD_VIEWS = ['depth', 'eq', 'mask', 'normals', 'edges', 'dino', 'spectrum'] as const;
export type FieldView = (typeof FIELD_VIEWS)[number];
```

| View | Reads | Colour map | Available |
|---|---|---|---|
| `depth` | `T0.r` | grey | after `setSignals` |
| `eq` | `T0.g` | grey | after `setSignals` |
| `mask` | `T2.a` | grey (white everywhere in scene mode) | after `setSignals` |
| `normals` | `T2.rgb` | `½n + ½` | after `setSignals` |
| `edges` | `uEdges` | grey | `edges` group added |
| `dino` | `uD0.rgb` (PCA components 1 to 3, already 0..1) | RGB | `dino` group added |
| `spectrum` | `uF1.a` | grey | `fourier` group added |

Every value is clamped to 0..1. The view pass draws into its own target (1024, with mips) and that target is drawn into the canvas, as `render` does, so a view looks as sharp as a look. The look's render target is not touched: Export and `toBitmap` always give the last look, whichever tab is showing. `drawField` returns false and draws nothing when the view's group is missing (after a context loss, or a group this photo never computed); the UI then shows the look. `fieldViews()` lists exactly the views that would draw.

The UI's `image` tab is the crop itself: the UI draws `engine.original()` as v0's compare view does, so the renderer needs no image texture.

## 5. The engine

`app/src/engine/` (new). Why a module and not more UI code: without it, the UI would have to know which looks need which models, how to cache model outputs per photo, and what a mode change invalidates; and the CLI's render page would have to repeat that. Two real users (the app, the CLI page), plus the dev page that exercises it before the UI exists.

```ts
// core/engine.ts (contract)
export type SubjectMode = 'person' | 'scene' | 'object';
export type EngineProgress = Progress | { stage: 'fields'; group: 'base' | FieldGroup; done: boolean };
export interface Readiness {
  ready: boolean; // render() would work now
  downloads: { model: string; label: string; bytes: number; optional: boolean }[]; // missing models; optional = web-optional, needs store.download first
}

export interface Engine {
  /** New photo or new crop: crop, depth, the mode's mask, base fields. Replaces everything cached. */
  setPhoto(bitmap: ImageBitmap, crop: CropBox, subject: SubjectMode, onProgress: (p: EngineProgress) => void, signal?: AbortSignal): Promise<{ subjectFound: boolean }>;
  /** Same photo, other mode: runs the mask model if this mode has no cached mask, then re-derives. */
  setSubject(subject: SubjectMode, onProgress: (p: EngineProgress) => void, signal?: AbortSignal): Promise<{ subjectFound: boolean }>;
  readonly subject: SubjectMode;
  /** What a look (and optionally another mode) still needs on this device. Never downloads. */
  readiness(target: { look?: LookId; subject?: SubjectMode }): Promise<Readiness>;
  /** Runs the models and derives the field groups the look needs, downloading models if absent. */
  prepare(look: LookId, onProgress: (p: EngineProgress) => void, signal?: AbortSignal): Promise<void>;
  render(look: LookId, params: Params): void; // throws FieldsMissing until prepare(look) resolved
  /** M8, compose (6.5): looks A and B combined by a blend. Throws FieldsMissing until both looks are prepared. */
  render2(a: Layer, b: Layer, blend: Blend): void;
  /** M8, field views (4.4): draws one field into the canvas. False, drawing nothing, when its group is not computed. */
  renderField(view: FieldView): boolean;
  /** M8: the views renderField can draw now (the base views once a photo is set, plus those of computed groups). */
  fieldViews(): FieldView[];
  /** The last render or render2 (never a field view); after render2, `layer` gives A or B alone (M8, compose tiles). */
  toBitmap(size: number, layer?: 'a' | 'b'): Promise<ImageBitmap>;
  exportPNG(size: number): Promise<Blob>; // the last render or render2
  /** A copy of the current crop (the compare view). */
  original(): Uint8ClampedArray | undefined;
  dispose(): void;
}
export interface EngineDeps { signals: SignalsApi; store: ModelStore; createRenderer: CreateRenderer }
export type CreateEngine = (canvas: HTMLCanvasElement, deps: EngineDeps) => Engine;
```

Fixtures (the parity, dev and CLI test pages, `tests/engine/`) need no hook on the engine: `engine/fixture-signals.ts` makes a `SignalsApi` that answers `crop` and `run` from a fixture's files (`loadFixture`, `loadFixtureOutputs`) and rejects tasks the fixture lacks with `ModelLoadFailed`. It is passed as `deps.signals`, so tests run the real engine code.

Behaviour:

- `setSubject` does not prepare: after it resolves, the caller calls `prepare(look)` again for the current look (its groups were dropped). Keeping the two apart keeps each call's cost visible.
- `prepare(look)`: for each group in `look.fields` that the renderer lacks: get the model output it needs (`FIELD_TASK`: `edges` from `edges`, `dino` from `features`, `relief`, `tone` and `fourier` from none) from the cache or by `signals.run`, then `renderer.addFields`. Groups the look does not need are not touched.
- Cancellation follows 3.3: a caller's `AbortSignal` detaches that caller only. A new `setPhoto` makes everything for the old photo stale (a generation counter): downloads continue and are stored, model runs in flight finish and their outputs are dropped, stale field groups are discarded. A `prepare` for another look while one runs waits for it. The same task is never run twice concurrently for one photo (in-flight promises are shared).
- Downloads follow the signals rule (3.3): `web-default` models download inside `setPhoto` / `prepare` with progress; a missing `web-optional` model makes `prepare` or `setSubject` reject with `ModelNotInstalled`. The UI reads `readiness()` first, asks the user with the size (UX decision 3), calls `store.download`, then `prepare`. The CLI checks `readiness()` and exits 3 when anything is missing (`render` never downloads).
- `render2`, `renderField`, `fieldViews` and the `layer` of `toBitmap` pass straight to the renderer (4.3, 4.4, 6.5), which throws `FieldsMissing` for either look as `render` does. The UI prepares both looks of a compose (`prepare(a.look)`, then `prepare(b.look)`) and never prepares a group just to show its field view.
- The engine imports `LOOKS` itself (data, not a dependency worth injecting). `LooksDev.tsx` and the `?cli=1` page compose it with `createEngine(canvas, { signals, store, createRenderer })`; `main.tsx` does so for the UI in M8.

Tests: Vitest with fakes for `SignalsApi`, `Renderer` and `ModelStore` (call logs): caching per photo and mode, what a mode change re-runs (only the missing mask) and drops (all groups), `prepare` only touches the look's groups, a new photo makes old results stale without stopping downloads, no duplicate task runs, `FieldsMissing` then `prepare` after a simulated context loss, `readiness` sizes for each backend. Playwright (`tests/engine/`, new folder, Chromium, fixtures): every look renders on `?dev=looks&fixture=a` and differs from its neighbours; scene and object modes on fixture c; `FieldsMissing` before `prepare`.

### 5.1 The dev page: `?dev=looks`

`app/src/dev/LooksDev.tsx`, lazy-loaded, available in production like `?dev=signals` (it is how the owner tries new looks on a phone before the redesigned UI exists). Plain and unstyled on purpose (it is a test bench, not a UI design): drop a photo or pick a fixture, subject mode radio, every look grouped by family, preset buttons, one generic input per param (range, colour, select, checkbox, honouring `when`), the readiness line ("needs DINOv2-small, 44.4 MB"), timings per step and the backend. It uses only `CreateEngine`, `LOOKS`, `FAMILIES` and the store, so it also proves those contracts are enough for a UI.

**Dev flag for the current UI.** Until the redesign lands, `main.tsx` passes the v0 UI only the four v0 looks; `?looks=all` adds every look with `fields: []` (the shading family and others that need only base fields, which the v0 UI can draw since T3 is a base texture). Looks with field groups are only in `?dev=looks` until the UI uses the engine (M8). No file in `app/src/ui/` changes before M8.

## 6. Looks and the param metadata contract

### 6.1 Families, looks, presets

- **Look**: what the user picks and what a URL names. One shader program and one param list. 29 looks (catalogue in [looks.md](looks.md)).
- **Family**: a label that groups looks for navigation (Depth, Lines, Shading, Print, Features, Fourier; names from ui.md decision 11). Data on the look; regrouping is a data change.
- **Preset**: a named set of params of one look. At least 2 per look; `presets[0]` is the default look with `params: {}`.

When are two lab looks one look with a style select, and when two looks? **Styles that share most params stay one look** (v0 moiré: every style uses wavelength, depth cycles, detail; the new dither look: the lab's `bayer_hd` and `clay_dither` differ only in what is dithered). **Styles with their own params are separate looks** (the eight shading materials share only the light). This keeps `when` conditions rare: v0 moiré shows how quickly they grow when unrelated styles share one param list.

v0's four looks keep their ids (`depth`, `moire`, `bands`, `topo`), params and presets, so existing share links keep working.

### 6.2 Contract (`core/effects.ts`)

```ts
export type LookId = string; // v0: a union of 4 ids. Checked at runtime: isLookId(id) against LOOKS (URL, CLI)
export type FamilyId = string;
export interface Family { id: FamilyId; label: string } // FAMILIES: display order = array order

/** One condition of `when`: another (select) param has one of these values, or (M5) the subject mode is one of these. */
export type Condition = { param: string; in: string[] } | { subject: SubjectMode[] };

interface ParamBase { id: string; label: string; when?: Condition[]; hint?: string; symbol?: string } // M8: hint, symbol
export type Param = ParamBase & (
  | { kind: 'number'; min: number; max: number; step: number; default: number; unit?: Unit }
  | { kind: 'color'; default: string }
  | { kind: 'select'; options: { value: string; label: string }[]; default: string; palette?: true } // M5: options are PALETTES ids
  | { kind: 'boolean'; default: boolean });

export interface Preset { id: string; label: string; params: Record<string, ParamValue> }

export interface LookInfo {
  id: LookId;
  label: string;
  family: FamilyId;
  fields: FieldGroup[];  // field groups beyond the base set; [] for most looks. Static (section 1).
  main: string[];        // param ids in priority order; the UI shows the first N that are visible (`when`), N its own constant
  params: Param[];       // Param.default = the default look
  presets: Preset[];     // >= 2; presets[0] = the default look, params {}
  formula?: string[];    // M8: one or two display lines (Unicode, `_x` a subscript)
}
// effects/meta.ts is an index: it concatenates effects/families/*.ts (v0's four looks move there too) and exports
// LOOKS (all looks), FAMILIES, isLookId, and EFFECTS (deprecated: the v0 four, which the v0 UI lists)
/** @deprecated M5 transition only, removed in M8 when the UI moves to the engine. */
export type EffectInfo = LookInfo;
export type EffectId = LookId;
```

Why each addition earns its place:

| Field | Why | Instead of |
|---|---|---|
| `LookId = string` | Looks arrive over several PRs, each filling a family stub (section 11). A union would either be edited by every look unit or name looks that do not exist yet, so the type would lie until M6 ends. Where an id comes from outside (URL, CLI), `isLookId` checks it; completeness moves to tests (6.3), which also catch what a type cannot (a look with no golden). | a 27-member union in core |
| `family` | The UI needs grouping for 29 looks; families are data so the UX session can regroup without code. | a family list in the UI |
| `fields` | Lazy loading: the engine and the UI know before rendering what a look needs and what it would download. | the UI knowing which looks need DINO |
| `main` | Replaces the UI's per-effect `MAIN_PARAMS` (`ui/look.ts`), the last per-look knowledge in the UI. A priority list (not a flag per param) because `when` can hide a main param and the next one fills in, which v0's list already relies on. How many the UI shows first is a screen decision, so the number (v0: `MAIN_MAX = 4` in `ui/look.ts`) stays in the UI; new looks list at most 3, and the UI shows 3 (`MAIN_MAX = 3`, UX decision 2). | per-look UI code |
| `Condition.subject` | In scene mode, background params do nothing (section 2.2). The UI hides exactly what the shader ignores, as v0 promised for selects. | dead sliders in scene mode |
| `palette` on select | ~10 looks pick a multi-stop colour ramp; the flag lets the UI draw swatches from `PALETTES` (exported data) instead of words (kept, UX decision 6). | a new param kind |
| `formula`, `hint`, `symbol` (M8) | The audience knows some maths and ML (ui.md 1): the inspector shows each look's formula, a tooltip per param and the symbol a param stands for (`λ`, `K_s`). Display text on the data the look already is, filled by the look units from section 3 of [looks.md](looks.md) and checked in the owner's taste review, not by tests. | text in the UI per look |

`effectiveParams(info, params, subject = 'person')` and `isActive(...)` take the subject for `subject` conditions; everything else in `core/params.ts` is unchanged. `checkParams(info, raw)` is added for the CLI: the same rules as `validateParams`, but it reports every problem (unknown id, wrong kind, out of range, off the step grid, with the nearest valid value) instead of dropping or snapping.

Not added, on purpose: control widgets other than v0's, preset thumbnails, per-param shuffle rules (ui.md: none needed; randomise is seeded over `number` params).

### 6.3 Invariants (tests, `effects/meta.test.ts`)

For every look: unique id; known family; `presets.length >= 2`, `presets[0].params` is `{}`, every preset value valid and on its grid; every `main` id exists; for every combination of its select values and every subject mode, at least one `main` param is visible; new looks list at most 3 `main` params (v0's lists stay as they are); controllers declared before the params they control (v0 rule); every look has a program (`programs.test.ts`) and goldens covering its code paths (`goldens.test.ts`, [looks.md](looks.md) section 5); `fields` only names known groups; `formula`, where given, has one or two non-empty lines, and `hint` and `symbol` are non-empty. `meta.ts` and everything it imports stay free of DOM and GLSL imports, so Node (the CLI) can import it: a Vitest file in the `node` environment imports it.

### 6.4 URL hash

`e=<look>&p=<base64url JSON>` as v0, plus `&s=scene|object` when the mode is not `person`. Old links decode unchanged. M8 adds the preset and compose keys (6.5). A link with `s=object` on a device without the model: the UI offers the download or falls back to person with a note (UX decision 4).

### 6.5 Compose: two looks (M8, unit U6; ui.md 2.5 and D3)

The user combines look A with look B. ui.md presents it as an equation, and the renderer implements exactly that equation:

```text
C = lerp(A, X, α·m)
X = (Y(A), CbCr(B))   chroma: A's brightness, B's colour
X = A ⊙ B             multiply
X = B                 over
m = 1 | mask | 1 − mask   where = all | subject | background
```

Y and CbCr are full-range BT.601 (the JPEG form): `Y = 0.299 R + 0.587 G + 0.114 B`, `Cb = (B − Y) / 1.772`, `Cr = (R − Y) / 1.402`, back with `R = Y + 1.402 Cr`, `G = Y − 0.344136 Cb − 0.714136 Cr`, `B = Y + 1.772 Cb`; X is clamped to 0..1. `mask` is `T2.a`, the raw mask, so in scene mode (mask = 1) `subject` equals `all` and `background` gives A; the UI hides `where` in scene mode, as it hides other dead controls.

```ts
// core/renderer.ts
export const BLEND_MODES = ['chroma', 'multiply', 'over'] as const;
export const BLEND_WHERE = ['all', 'subject', 'background'] as const;
export type BlendMode = (typeof BLEND_MODES)[number];
export type BlendWhere = (typeof BLEND_WHERE)[number];
export interface Layer { look: LookId; params: Params }                     // resolved params
export interface Blend { mode: BlendMode; where: BlendWhere; mix: number }  // mix = α, 0..1
```

`render2` draws A and B into two layer targets (`RGBA8`, 1024; looks render in 0..1 and the canvas is 8-bit, so nothing is lost), then one mix pass writes the usual render target. Preview, `toBitmap` and `exportPNG` then work unchanged and give C. `toBitmap(size, 'a' | 'b')` reads a layer target, so the compose tiles never draw on the preview; the UI turns them into A's luma and B's chroma on a small canvas (ui.md D4). A look is a pure function of fields and its own params, so A and B need nothing new from the looks; the groups bound are the union of both looks' `fields` (units are fixed by name, 4.3).

**Recipe** (`core/recipe.ts`, U6). One codec for the recipe panel (ui.md 2.7), the URL hash (6.4, ui.md 3.4) and the CLI's `--recipe` ([local.md](local.md) section 9), pure TypeScript with no DOM so the CLI bundles it:

```ts
export interface RecipeLayer { look: LookId; preset?: string; params: Params } // params: only what differs from the preset
export interface Recipe {
  v: 1; subject: SubjectMode; a: RecipeLayer;
  b?: RecipeLayer; mode?: BlendMode; where?: BlendWhere; mix?: number;       // mode, where default chroma, subject; mix required with b
}
export function encodeHash(r: Recipe): string;        // e, p, s; pr; e2, p2, pr2, mix, mm, mw
export function parseRecipe(text: string): Recipe;   // JSON, link, hash or code; throws RecipeInvalid listing every problem (checkParams)
export function resolveRecipe(r: Recipe): { a: Layer; b?: Layer; blend?: Blend; subject: SubjectMode };
```

`pr` and `pr2` (the preset ids; omitted for `presets[0]`) are added to ui.md 3.4's keys, so a link keeps the selected preset chip and its "edited" mark; v0 links have neither and decode as before. The code form is the hash string in base64url.

Tests: Vitest for the codec (round trips json ↔ hash ↔ code with and without B; every v0 link in `params.test.ts` decodes as before; `RecipeInvalid` names each bad value with the nearest valid one) and for the engine (`render2` throws `FieldsMissing` naming the missing look's groups; it binds the union of groups). Playwright on fixture a, v0 looks: for each mode and `where`, read back A, B (`toBitmap(1024, layer)`) and C, and check C against the formula computed in the test from A, B and the fixture mask (max error 2/255). No Python twin: A and B are parity-tested already, and the test is an independent implementation of three lines of maths.

## 7. Model library (phase 1)

Turns [local.md](local.md) sections 6 and 7 into a buildable spec with the owner's answers. The UX session designs the library screen; this section is what it reads.

### 7.1 Catalogue (`app/src/models/catalogue.ts`, pure data)

```ts
export interface ModelFile { repo: string; revision: string; path: string; bytes: number; sha256: string }
export interface ModelVariant {
  backend: 'webgpu' | 'wasm';
  dtype: 'fp32' | 'fp16';
  requires?: 'shader-f16'; // WebGPU adapter feature this variant needs (every fp16 variant on WebGPU)
  inputSize?: number;      // when variants differ (BiRefNet 1024 / 512)
  file: ModelFile;
}
export interface ModelEntry {
  id: string; // stable: catalogue, store, CLI, share links never change it
  task: Task;
  label: string;
  summary: string; // one or two plain sentences: what it is good and bad at
  tier: 'web-default' | 'web-optional';
  licence: { spdx: string; url: string; attribution: string };
  upstream: string; // the original project, credited on the library screen and in licences.txt
  variants: ModelVariant[]; // in preference order; see pickVariant
  speed: { device: string; seconds: number }[]; // measured (M0, M4)
}
export const CATALOGUE: readonly ModelEntry[];
export function modelFor(task: Task): ModelEntry; // phase 1: exactly one model per task (tested)
/** Index of the first variant for this backend whose `requires` the adapter meets. Undefined only for birefnet-lite on
 *  WebGPU without shader-f16: the object worker then starts in WASM (section 3.3). */
export function pickVariant(entry: ModelEntry, backend: Backend, shaderF16: boolean): number | undefined;
```

No `examples` field: the library screen's one example per model is `app/public/models/<id>.webp`, rendered by U7 (UX decision 8). `summary` and `speed` stay because `models list` in the CLI prints them. Simpler than local.md's draft, on purpose: one file per variant (every model here is one `.onnx` file), no `python` runtime and no `commercialUse` flag (phase 3 and non-commercial models are not built; adding either later is additive), and the repo per variant, because BiRefNet's two variants come from different repos.

| id | Task | Tier | WebGPU variant | WASM variant | Licence |
|---|---|---|---|---|---|
| `da-v2-small` | depth | web-default | fp32 `onnx/model.onnx`, 99.1 MB | fp16 `onnx/model_fp16.onnx`, 49.6 MB | Apache-2.0 |
| `modnet` | mask-person | web-default | fp16 (needs `shader-f16`) 13.0 MB, else fp32 26 MB, `preferredLayout: 'NCHW'` | fp16, 13.0 MB | Apache-2.0 |
| `birefnet-lite` | mask-object | web-optional | 1024 WebGPU export, fp16 (needs `shader-f16`), 114.8 MB; without `shader-f16` the 512 WASM variant | 512 export, fp16, 98.5 MB | MIT |
| `teed` | edges | web-default | `teed.onnx` fp32, 0.2 MB | same file | MIT |
| `dinov2-small` | features | web-optional | fp16 `onnx/model_fp16.onnx` (needs `shader-f16`), 44.4 MB, else fp32 `onnx/model.onnx`, 88.5 MB | fp16, 44.4 MB | Apache-2.0 |

Repos and revisions: the v0 pins for `da-v2-small` and `modnet`; `onnx-community/dinov2-small@8b1f705a3a7f6f062f6bdd21986c1583d3ef105d`; the BiRefNet exports and TEED come from **the project's mirror**, one Hugging Face repo holding all three (owner decision, 2026-11-30); it is `depth-atlas/depth-atlas-models@5585a5228d478498ff80d8274c1b302eaf0f8b06` (`MIRROR` in `catalogue.ts`; Owner action 1, done 2026-12-03), holding the files unchanged (same sha256) from the pinned community repos `jiabins0303/birefnet-lite-1024-webgpu@1ad01cef0f4101a285c5a3e0bd7f15597d93403f`, `studioludens/birefnet-lite-512@962e67969ec6acec9c19fab76acee4f5e22e990c` and `Shaboomi/teed-onnx@21b62020eba372c54ef1d9c07f9a3eb8adc364ab` (from `spikes/m4-models/models.json`), each with its licence and a model card crediting the authors and exporters. Object mode is offered on desktops since then (`OBJECT_MODE` in `main.tsx`). Why mirror: each is a single-person repo that can disappear or change; MIT allows mirroring with the licence and attribution. TEED is included because it is the same risk at 0.2 MB.

Sizes and hashes are never typed by hand: `tools/model_files.mjs` reads the Hugging Face API at each pinned revision (`/api/models/{repo}/tree/{revision}`: LFS `size` and `oid`, the sha256) and writes `app/src/models/files.json`, which `catalogue.ts` imports. `licences.txt` lists the models from the catalogue instead of today's hand-written block in `vite.config.ts`.

### 7.2 ModelStore (`core/models.ts` contract, `app/src/models/store.ts`)

```ts
export type ModelState =
  | { kind: 'absent' }
  | { kind: 'downloading'; loaded: number; total: number }
  | { kind: 'ready' }
  | { kind: 'failed'; reason: 'network' | 'quota' | 'integrity' } // network: retry may work; quota: free space first; integrity: report
  | { kind: 'evicted' }; // was ready last session, the browser removed it (until downloaded again or dismissed)

/** A model and one of its variants (index into ModelEntry.variants), chosen by the caller with pickVariant. */
export interface VariantRef { model: string; variant: number }

export interface ModelStore {
  state(ref: VariantRef): Promise<ModelState>;
  /** Calls for the same ref share one download. `signal` only detaches this caller; the download goes on. */
  download(ref: VariantRef, onProgress: (p: { loaded: number; total: number }) => void, signal?: AbortSignal): Promise<void>;
  cancel(ref: VariantRef): void;                           // stops the shared download (the library's cancel button only)
  read(ref: VariantRef): Promise<Uint8Array>;              // rejects with ModelNotInstalled if absent; never downloads
  remove(model: string): Promise<void>;                    // every variant's file
  dismiss(model: string): void;                            // evicted -> absent

  usedBytes(): Promise<number>;                            // sum of catalogue sizes of files present
  onChange(listener: (model: string) => void): () => void; // the library screen follows downloads the engine starts
}
```

The store knows files, not devices: the caller (the signals facade, the library screen) picks the variant for the current backend, which can change after a WebGPU fallback. Two implementations, which is why the interface exists: the browser store (Cache API, here) and the local store (the local server's API, [local.md](local.md) section 8).

Browser store rules (from local.md section 4's measurements):

- One cache, `depth-atlas-models-v1`, keyed by the file's Hugging Face resolve URL (`https://huggingface.co/{repo}/resolve/{revision}/{path}`). Whether a file is installed is never stored, always computed (`cache.match`), so it cannot drift from what is really there; `downloading` and `failed` live in memory for the current page only.
- Download on the main thread with `fetch` and a stream reader into a buffer of the catalogue size (progress), then check the size and sha256 (`crypto.subtle.digest`), then `cache.put`. A cancelled or failed download stores nothing (the Cache API only keeps complete responses, so a restart starts from zero: accepted for files up to 115 MB). `QuotaExceededError` gives `failed: quota` (the reported quota cannot predict it, local.md 4).
- Delete file by file (`cache.delete(url)`), immediate in Chrome and correct after a restart in WebKit (measured).
- Eviction: a `localStorage` list of models seen ready; on start, a listed model whose file is gone is `evicted` until the user downloads it or `dismiss` takes it off the list.
- Sweep on start: delete every entry of `depth-atlas-models-v1` whose URL the catalogue does not name (any variant). A revision bump or the move of BiRefNet and TEED to the mirror would otherwise leave old files behind, invisible and counted against quota.
- `navigator.storage.persist()` on the first `web-optional` download (Firefox shows its own prompt; Chrome and Safari decide silently).
- One-time migration: v0 visitors have the default models in transformers.js's cache (`transformers-cache`), keyed by the same URLs. On first start, copy the entries the catalogue names into our cache after checking each one's size and sha256 like a download (a bad entry is skipped and downloads normally later), then delete `transformers-cache`. Saves returning visitors a 120 MB download and leaves no orphaned files.

Tests (Vitest, fake `caches` and `fetch`): progress events, size or hash mismatch gives `integrity` and stores nothing, two callers share one download, a caller's abort does not stop it, `cancel` stores nothing, quota mapping, eviction detection and `dismiss`, the sweep, migration (including a corrupt entry), `usedBytes`, `onChange` during a download. Playwright (`prod` project, Hugging Face stubbed as today): a download and a delete through `?dev=looks`.

### 7.3 What the hosted site offers

Default models download on first use, as in v0, with progress. TEED (0.2 MB) downloads when an ink look is first prepared. DINOv2-small (44.4 MB) and BiRefNet_lite (114.8 / 98.5 MB) are `web-optional`: listed in the library with size and licence, and downloaded only when the user agrees (from the library, or when picking a features look or object mode).

## 8. Local package and CLI (phase 2)

Specified in [local.md](local.md) sections 8 and 9 with the owner's answers (Node 22+, Chrome or Edge, npm `depth-atlas`, models in `~/.depth-atlas/models`, Windows and Linux "should work, untested", `render --json` returns the PNG path and the resolved params). From the engine side it needs: `LOOKS` and `core/params.ts` importable in Node (6.3), the catalogue and `files.json` (7.1), a second `ModelStore` implementation (7.2), and a `?cli=1` page that drives the engine (local.md 9). Phase 3 (Python helper) stays a proposal; nothing here blocks it: the catalogue's `variants` can gain a `python` runtime, the `ModelStore` interface does not assume ONNX, and the local server can start a helper process.

## 9. Leftovers from v0

| Item (source) | Status | Where |
|---|---|---|
| `signals/README.md` (signals.md acceptance) | never written | U3 writes it, with the memory numbers |
| Parity suite in WebKit (effects.md acceptance: "spot-checked once in Safari and Firefox") | the live site was checked by hand in WebKit and Firefox (MAE 1.5 to 1.7/255 vs Chrome); the parity suite itself never ran outside Chromium | U4a adds a `PW_BROWSER=webkit` option to the parity config, run by hand (Playwright's WebKit is installed); results in `render/README.md` |
| Android Chrome (v0 definition of done) | untested | Owner action 3 |
| Params ignored only at certain numbers stay visible (topo `minor` when `majorEvery` <= 1, `bgInk` when `bgAlpha` = 0); `when` covers selects only (M3) | accepted for v0 | stays: number-valued conditions would be a new condition kind for two params. Subject-mode conditions (6.2) are added because they hide many params in a whole mode |
| Unticked boxes in effects.md 6 and signals.md 5 for work that is done (derive unit tests, progress events, allowed hosts) | housekeeping | U1 ticks them with a pointer to the test that covers each |
| README demo GIF is a 24-frame slideshow (M3 note) | optional | M8, together with the new looks in the README |

## 10. Budgets

Measured numbers are marked (M0, M3, M4, M5 spike); the rest are targets.

| Budget | Target | Basis |
|---|---|---|
| Download, person mode (default set + ORT + app) | WebGPU 119.5 MB, WASM 70.0 MB (unchanged) | M3 measured 119.5 (99.1 + 13.0 + 6.8 + 0.6); WASM computed |
| Download, scene mode | 13.0 MB less (no MODNet) | catalogue |
| Download, lazy and optional | TEED +0.2; DINOv2 +44.4; BiRefNet +114.8 (WebGPU) or +98.5 (WASM); all hosted models on WebGPU: 278.9 MB | M4 |
| Cold start to first look, 50 Mbit/s, person mode | < 60 s (v0 rule) | M3 measured 25.3 s on WebGPU |
| First features look, cold, 50 Mbit/s | < 12 s | estimate: 7.1 s download + 0.4 s session + 0.09 s model + 0.7 s reduction (measured parts) |
| First object mode, cold, 50 Mbit/s | < 30 s | estimate: 18.4 s download + 2.5 s session + 1.8 s model + 0.9 s derive |
| Mode switch with a cached mask | < 1.5 s | the v0 derive budget (0.87 to 0.93 s measured) |
| Each field group, first time per photo and mode | < 1 s on an M-series laptop | M5 spike: 0.23 to 0.71 s in Node; U4b and U4c re-measure in Chrome |
| Frame time, any look at 1024 | < 16 ms on an integrated GPU; < 4 ms on an M3 | v0 measured 0.8 to 1.8 ms; the heaviest new shaders read about 48 texels per pixel (dither, cell 4: 16 pixels from 3 textures) or 5 per contour |
| Shader compile, first use of a look | < 150 ms | v0 measured about 75 ms per program |
| GPU memory for fields | < 150 MB | section 4.3: 64.3 MB base and target + 83.9 MB groups |
| Retained CPU memory outside model sessions | < 120 MB (v0: about 50 MB) | section 4.3: 58.7 MB packed base copies + 21 MB `GroupFields` + about 23 MB engine cache; the Fourier group adds about 150 MB while it runs |
| Memory per browser process, desktop | < 1.5 GB (v0 rule) | BiRefNet and DINO not measured: U3 measures and applies the decision rule of section 3.3 |
| Phones | object mode and features looks may not fit; then they show a clear error and the rest works | not measured: Owner action 3 |

## 11. Milestones and work units

Each unit runs in its own worktree, owns the files listed (plus its own tests) and opens a PR, as in M2. Shared files (`core/`, `main.tsx`, `package.json`, CI workflows, `vite.config.ts`, `playwright.config.ts`) belong to the main session; a unit changes one only where the table grants it, and otherwise says what it needs in its report. "Starts" says what must be merged first. Nothing before M8 touches `app/src/ui/`, `tests/e2e/` or `docs/spec/ui.md`, with one exception: U1 makes the mechanical type fixes the new contracts force on two UI test files, `app/src/ui/editor/Controls.test.tsx` (its `EffectInfo` literal gains `family`, `fields`, `main`) and `app/src/ui/PortraitApp.test.tsx` (its fake `Renderer` gains `addFields` / `hasFields` and a `setSignals` that resolves `{ subjectFound }`). Test files are type-checked by `npm run check`, so without this U1 could not go green. No UI source file changes.

**Skeletons first, so parallel units never edit the same file.** Every index that several units add to is created once, with stub entries, by the unit that owns it: U1 creates `effects/families/{depth,lines,shading,print,features,fourier}.ts` (v0's depth moves into `depth.ts`, moiré, bands and topo into `lines.ts`, the rest empty) with `effects/meta.ts` concatenating them, and stub `dev/LooksDev.tsx` and `cli-page.tsx` for the two routes it adds; L0 does the same for `families/*.gl.ts` and `effects/programs.ts`; U4a creates `render/fields/index.ts` with stub `fourier.ts`, `relief.ts`, `dino.ts` (they throw "not built"); U3a makes `tools/export_fixtures.py` load every `explore/appref/looks_*.py` module it finds (each exports `GOLDENS` and `render`) and write that module's goldens to `golden/index-<family>.json`, which the parity test reads next to v0's `index.json`; and makes `tools/export_test_vectors.py` load every `explore/appref/vectors_*.py` module (each exports `CASES` and its output folder), so U3a (signals), U4a (T3), U4b and U4c each own one vectors module. A unit that fills a stub owns that file from then on and rebases onto the merged skeleton before its PR. Timings a unit measures go in its PR description; the main session copies them into the README of the folder.

### M5: engine foundation (starts now)

| Unit | Owns | Starts | Done when |
|---|---|---|---|
| **U1 contracts** (main session, small) | the two UI test files above (type fixes only), `core/*` (types of sections 3.5, 4.3, 5, 6.2, 7.2; `effectiveParams` with subject; `checkParams`; hash `s=`), `effects/meta.ts` and `effects/families/*.ts` (v0 looks move there and get `family`, `fields: []`, `main`, subject conditions: looks.md 4), `main.tsx` (`?looks=all`; `?dev=looks` and `?cli=1` routes with stub pages), `playwright.config.ts` (`tests/engine`, `tests/cli` projects), the spec checkbox housekeeping | now | `npm run check` green with the v0 UI unchanged; `meta.test.ts` invariants (6.3) pass for the four v0 looks; params tests for subject conditions, `checkParams` and the hash |
| **U2 model store** | `app/src/models/` (catalogue, `files.json`, browser store, `index.ts` `defaultStore()`), `tools/model_files.mjs`; granted: the `licences.txt` plugin in `vite.config.ts` (models from the catalogue instead of `MODEL_NOTICES`) and `tests/prod/licences.spec.ts` (the model list) | U1 | store tests (7.2) green; `files.json` generated at the pinned revisions; catalogue tests (one model per task, `pickVariant` for WebGPU with and without `shader-f16` and for WASM, sizes match `files.json`); `licences.txt` lists the five models |
| **U3a reference signals + fixtures** | `explore/appref/signals_onnx.py` (adds TEED, DINOv2, BiRefNet), `explore/appref/vectors_signals.py`, `tools/export_fixtures.py` and `tools/export_test_vectors.py` (both registries), `app/fixtures/` (new files), `app/fixtures/README.md`, `core/fixtures.ts` (`loadFixtureOutputs`, granted) | U1 | fixtures `a`, `b` and new `c` (the CC0 cat from `tools/scenes/`) have `edges.u8` and `features.f16`; `c` also has `image.png`, `depth.u16`, `mask.u8` (MODNet), `mask-object.u8` (BiRefNet 1024 export on CPU); preprocessing vectors for the new tasks; v0 goldens regenerate byte-identical through the registry; pytest green |
| **U3 signals v2** | `app/src/signals/*` (incl. the object worker), `app/src/dev/SignalsDev.tsx`, `tests/prod/csp.spec.ts` (the HF fetch now comes from the page, not the worker), `tests/real/*`; granted: drop `@huggingface/transformers` from `package.json`, the CSP and `optimizeDeps` lines of `vite.config.ts`, the bundle-package lines of `tests/prod/licences.spec.ts` (after U2's change) | U1, U2; U3a for the integration test | section 3 acceptance: transformers.js gone; `compute()` unchanged for the v0 UI (dev page r >= 0.9999, IoU >= 0.99 on both backends); `run()` for all five tasks with the dev page numbers of 3.6; `ModelNotInstalled` for optional models; forced fallbacks recover, and a forced BiRefNet failure leaves the main worker on WebGPU; tensor types per export and memory recorded, decision rule of 3.3 applied; `signals/README.md` |
| **U4a field plumbing** | `app/src/render/*` except the group files of U4b and U4c (incl. array uniforms, binding from `LookInfo.fields`, `FieldsMissing`), `render/fields/types.ts` (as 4.2), `index.ts` + stubs, `edges.ts`; granted: the `UniformValue` type in `effects/programs.ts` (adds the `vec4` array case, before L0 exists); `explore/appref/vectors_derive.py`, `app/src/dev/Parity.tsx`, `tests/parity/*` (reads `index-*.json` and `subject`, fixture c, a `PW_BROWSER=webkit` option in its own config), `explore/appref/derive.py` (T3) | U1 | T3 uploaded and v0 fields bit-identical; `addFields` / `hasFields` / `FieldsMissing`; after a context loss (`WEBGL_lose_context`) the base fields come back and groups throw `FieldsMissing` until added again; parity page adds groups from fixture outputs; all v0 parity green |
| **U4b Fourier and relief fields** | `render/fields/fft.ts`, `fourier.ts`, `relief.ts`, `clahe.ts`, `explore/appref/fourier.py`, `explore/appref/vectors_fourier.py` | U1 (pure functions); the PR merges after U4a | unit tests vs appref vectors (FFT round trip and vs numpy, CLAHE vs cv2 on 3 inputs, each output channel MAE < 1e-5 on fixture a); timings in Chrome in the PR |
| **U4c DINO fields** | `render/fields/dino.ts`, `linalg.ts`, `resize.ts`, `guided.ts`, `explore/appref/dino.py`, `explore/appref/vectors_dino.py` | U1 (pure functions); the PR merges after U4a | unit tests vs appref vectors: eigenvectors match numpy with the sign rule (abs cos > 0.999999 for components 0 to 5 on fixture a's features), cv2 resizes and box filter exact to 1e-6, every output channel MAE < 1e-4; timing in the PR |
| **U5 engine** | `app/src/engine/*` (incl. `fixture-signals.ts`), `app/src/dev/LooksDev.tsx` (fills U1's stub), `tests/engine/*` | U1 (fakes); U2 to U4 for the real wiring | section 5 tests green; `?dev=looks` runs every merged look on fixtures and on a real photo in Chrome with WebGPU and with `&backend=wasm` |

### M6: looks (each unit lands behind the dev flag)

| Unit | Owns | Starts | Done when |
|---|---|---|---|
| **L0 look kit** | `effects/palettes.ts`, `effects/params-kit.ts`, the shared GLSL files, `effects/program-kit.ts` (auto uniforms, ramp and light helpers; apart from the `effects/programs.ts` index to avoid an import cycle) and the `families/*.gl.ts` stubs, `explore/appref/looks_common.py`, `effects/goldens.test.ts` (exemption list); and the `normals` look end to end in `families/depth.*` as the pattern (also giving v0 depth's `palette` select `palette: true`) | U1, U3a (goldens registry), U4a (array uniforms) | [looks.md](looks.md) section 2 in code; `normals` passes parity on fixtures a and b |
| **L1 shading family** (clay, studio, chrome, foil, scan, engraved, xray, glow) | `effects/families/shading.*`, their shaders, `explore/appref/looks_shading.py`, their goldens and `index-shading.json` | L0, U3a | parity green for 8 looks; regression vs `round2.py` within looks.md 5 tolerances |
| **L2 lines and print** (terrain, topo `sunset` preset, dither, ink, ink-topo) | `effects/families/lines.*`, `print.*`, their shaders, `explore/appref/looks_print.py`, goldens; the topo `sunset` preset (v0 topo lives in `families/lines.ts`) | L0, U3a | parity green; dither covers both sources; ink regression vs `m4_looks.py` prototypes |
| **L3 Fourier and relief** (fourier-rgb, fourier-swap, fourier-band, relief) | `effects/families/fourier.*`, the relief entry in `families/depth.*` (L0 has merged), shaders, `explore/appref/looks_fourier.py`, goldens | L0, U3a, U4b | parity green |
| **L5 CLAHE looks** (moiré `fringes` style, moire-engraved, topo-engraving) | the `fringes` style in v0 moiré and the two new entries in `families/lines.*`, their shaders, `explore/appref/looks_clahe.py` (goldens in `index-clahe.json`) and the fringes case of the v0 moiré reference in `explore/appref/`, goldens; L2 has merged, so `families/lines.*` has no other writer | L2, U4b (CLAHE, tone group) | parity green; v0 moiré goldens unchanged; regression vs `moire4.py` and `topo_variants.py` as looks.md 3.7 says |
| **L4 features** (dino, dino-patches, dino-blocks, dino-clay, dino-moire, dino-topo) | `effects/families/features.*`, shaders, `explore/appref/looks_features.py`, goldens | L0, U4c, U3a | parity green |

Each look unit writes `formula` for every look it adds and `hint` (and `symbol` where the maths names one) for its params (6.2); L0 does so for v0's depth and L2 for moiré, bands and topo, which then live in files they own.

Each look unit also renders a contact sheet of its looks with every preset on fixtures b and c (a `tools/` script of its own, CC0 inputs only, output not committed) for the owner's taste check (Owner action 5).

### M7: local package (phase 2, can run alongside M6)

| Unit | Owns | Starts | Done when |
|---|---|---|---|
| **P1 server, store, CLI basics** | `local/` (package, esbuild bundle that resolves the app's `@/` imports, server, disk store, `looks`, `models`, `serve`), `app/src/models/local-store.ts`; granted: the `VITE_LOCAL` switch in `models/index.ts` and the CSP `connect-src` line in `vite.config.ts` | U1, U2 | the P1 checklist in [local.md](local.md) section 12 |
| **P2 render and publish** | `app/src/cli-page.tsx` (fills U1's stub), `local/src/render.ts`, `tests/cli/`; granted: `.github/workflows/publish-local.yml` and one Linux smoke job in the CI workflow; README "Using it from an agent" | U5, U6 (`core/recipe.ts`), P1 | the P2 checklist in [local.md](local.md) section 12 |

### M8: UI integration (from [ui.md](ui.md))

Two engine units first, then the UI. U6 can start now: it needs only merged M5 units and touches no file M6 or M7 owns.

| Unit | Owns | Starts | Done when |
|---|---|---|---|
| **U6 views and compose** | the field view and compose passes in `app/src/render/*` (4.4, 6.5), the spectrum channel in `render/fields/fourier.ts` with its twin in `explore/appref/fourier.py` and vectors in `explore/appref/vectors_fourier.py`, the engine methods in `app/src/engine/*`, `core/recipe.ts`; granted: the additions of 4.3, 4.4, 5 and 6.5 to `core/renderer.ts` and `core/engine.ts`, the fakes in the engine tests, view and compose buttons on `LooksDev.tsx`, `tests/engine/*` | U4a, U4b, U4c, U5 | the tests of 4.4 and 6.5 green; the spectrum channel matches its twin (MAE < 1e-5 on fixture a) and the other `uF0` / `uF1` channels are unchanged; `?dev=looks` shows every view and a compose of two looks |
| **U7 static images** | `tools/export_images.py` (appref renders: each look's `presets[0]` on fixture b, 256 px and 768 px WebP at `app/public/looks/<look>.webp` and `<look>-768.webp`; one example per model, its field view on fixture b, BiRefNet's object mask on fixture c, 256 px at `app/public/models/<id>.webp`), the images | M6 done (written earlier if useful, run once every look exists) | every look in `LOOKS` and every catalogue model has its images (a Vitest file checks); the script is deterministic (a second run changes no byte) |
| **M8 UI** | `app/src/ui/*`, `tests/e2e/*`, `main.tsx`; granted: removing the deprecated aliases (`EffectInfo`, `EffectId`, `EFFECTS`) and `?looks=all`, the `@fontsource` packages | U6, U7, L0 to L5 | [ui.md](ui.md) section 7 |

M8 moves the UI from `SignalsApi` + `Renderer` to `CreateEngine`: home, editor with field tabs (4.4) and `MAIN_MAX = 3` (deletes `MAIN_PARAMS`), compose and the recipe panel (6.5), library screen with U7's examples (no catalogue field: the path is the model id), download confirmations; README update (new looks, modes, demo). Release 0.2.0.

Order in practice: U1 first (hours); then U2, U3a, U4a, U4b, U4c and U5 in parallel; then U3 (after U2); then L0, P1 and U6 in parallel; then L1 to L4 and P2; then L5 (after L2); then U7 and M8.

## 12. Not measured

- The field groups in Chrome, Safari and on phones: the M5 spike timed them in Node's V8 on an M3 only. U4b and U4c re-measure in Chrome.
- Session memory of BiRefNet 1024 and DINOv2-small, alone and next to depth; anything on phones (iOS WebGPU limits for the 1024 export).
- The worker bundle saving from dropping transformers.js.
- Whether releasing an ONNX Runtime session in the main worker returns memory (M0 suggests the buffer pool keeps its high-water mark; the object worker and the decision rule of 3.3 do not depend on it).
- That exact ports of cv2's 16-bit CLAHE and `INTER_AREA` meet the 1e-5 and 1e-6 tolerances of U4b and U4c (planned, not yet shown).
- npm trusted publishing before the package exists (Owner action 2).
- Frame times of the new shaders (estimated from texel reads, section 10) and compile time for 29 programs.
- Download times at 50 Mbit/s for the new models (computed from sizes, not measured).
- Whether ORT-direct output equals v0's transformers.js output to the dev page thresholds (the M4 spike matched CPU with ORT direct; U3 proves it on the fixtures).

## UX decisions

The UX session answered every point the engine had built on a provisional default ([ui.md](ui.md), "Decisions the engine depends on", 2026-11-30). Engine-side consequences only:

1. **Look picker**: families, looks, preset chips, static thumbnails. Thumbnails and the 768 px home hero come from U7.
2. **Controls budget**: `MAIN_MAX = 3`, a UI constant. v0's `main` lists stay; the UI shows their first 3 visible params.
3. **Download consent**: as section 5 assumed: automatic for `web-default`, an inline confirm before a `web-optional` model.
4. **Subject mode**: as the default: person on start, `s=` in links, scene and object offered when `subjectFound` is false. Object only on desktop (3.3, owner decision after U3's memory numbers).
5. **Dead controls in scene mode**: hidden (`when` with `subject`).
6. **Palette params**: kept (`palette: true`).
7. **Param hints**: added, with `symbol` (6.2).
8. **Model library**: one example image per model (U7), no second photo and no catalogue field.
9. **Live thumbnails**: no.
10. **Progress**: no engine change. `{ stage: 'fields', group: 'base', done: true }` covers derive and upload (the renderer does both in `setSignals`), so the first-run list ticks both on it; its fetch lines use the `download` event's label.
11. **Names**: families Depth, Lines, **Shading** (was Clay; family id `shading`), Print, Features, Fourier; `fourier-band` is "Band-pass" and `dither` "Bayer dither". Look ids unchanged.

New requests: field views (D1) are 4.4; formula and symbols (D2) are 6.2; compose (D3) and the compose tiles (D4) are 6.5; `render --recipe` (D5) is [local.md](local.md) section 9.

## Owner questions

None open. Answered on 2026-11-30: TEED is mirrored with both BiRefNet exports in one repo (section 7.1); the three CLAHE looks v0 deferred are added (looks.md 3.7, unit L5); look and family names are settled in the UX session (UX decision 11).

## Owner actions

1. Done 2026-12-03 (`depth-atlas/depth-atlas-models`). Choose the account or org for the Hugging Face mirror, create the repo (one repo for the two BiRefNet exports and TEED) and upload the files with their licences and credits, or give an agent a write token for that one upload (never pasted into chat or committed). Object mode leaves the dev flag only after the catalogue points at the mirror.
2. Done 2026-12-03: npm needed the package to exist first, so 0.2.0 went out with a short-lived token; then `publish-local.yml` became the trusted publisher (direct publish allowed) and the token was removed. npm marks the trusted publisher validated only after a publish through it. npm: create the account that will own `depth-atlas` (handle only) and enable trusted publishing from GitHub Actions for this repo, so no npm token is stored (before P2). Not verified: npm may need the package to exist before trusted publishing can be set up, in which case the first publish uses a short-lived token the owner creates and deletes.
3. Phone checks: Android Chrome on the live site (open since v0); later, object mode and a features look on a phone via `?dev=looks`.
4. Optional: real Safari check via `safaridriver` ("Allow Remote Automation" in Safari's developer settings).
5. Taste review of the new looks and their second presets from each look unit's contact sheet, before M8.
