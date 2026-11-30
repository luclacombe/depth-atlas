# Portrait Lab: web app spec (v0)

Status: draft, 2026-11-28. Source of truth for the v0 build; the four linked specs are the per-area detail.

| File | What it covers | Who works from it |
|---|---|---|
| [README.md](README.md) | Product, scope, architecture, contracts, milestones | everyone |
| [foundation.md](foundation.md) | Repo, tooling, CI/deploy, shared types, fixtures, testing, privacy rules | M1 (main session) |
| [signals.md](signals.md) | Photo in, crop, depth + mask in the browser | main session (M0 spike, M1) |
| [effects.md](effects.md) | Derived fields, WebGL2 renderer, the 4 effect families, parity tests | M1, then effects session |
| [ui.md](ui.md) | Screens, interactions, avatar preview, export | M1 (bare), then UI session |
| [engine.md](engine.md) | After v0: subject modes, new signals, field groups, engine, look metadata contract, model library, M5 to M8 plan | owner, M5 to M8 units |
| [looks.md](looks.md) | After v0: the look catalogue (families, recipes, params, presets, parity) | M6 look units |
| [local.md](local.md) | Local package and CLI (phase 2, buildable with the owner's answers); model library design reasoning | owner, UX session, M7 units |

## 1. Product

Upload a portrait, get a striking avatar made from the photo's depth: moiré interference, contour bands, topographic lines, or the depth map itself. Everything runs in the browser; the photo never leaves the device. Sliders update live. Export a square PNG sized for GitHub (and anything else that uses a round avatar).

Who it is for: developers and designers who want a distinctive profile picture, and people who enjoy playing with generative image effects. Portfolio angle: real ML in the browser, real-time GPU rendering, a clean extensible effect system, and a reproducible research lab (`explore/`) the shaders are tested against.

### v0 scope

1. Upload JPEG/PNG/WebP (HEIC: clear message, not supported in v0).
2. Square crop the user adjusts (pan + zoom), starting as a top-centred square.
3. In-browser signals: relative depth (Depth Anything V2 Small) and subject mask (MODNet).
4. Four effect families, each one shader with presets:
   - **Depth**: raw scene depth, equalised subject depth, sunset ramp.
   - **Moiré**: sunset (default, the author's avatar), mono, accent, radial, rgb, dots, woven.
   - **Bands**: muted brick (default), butter brick, sunset cycle, coral.
   - **Topo**: mono, accent.
5. Auto-generated controls per effect (sliders, colours, toggles) plus preset chips and a Shuffle button.
6. Avatar preview: the result in a circle at profile size (296 px on GitHub, scaled down to fit small screens), 96 and 40 px, on GitHub dark and light page backgrounds.
7. Export PNG at 1024 / 512 / 460 px. Copy-link that restores effect + params (never the image).
8. Models are cached by the browser: repeat visits do not re-download them. (Full offline use needs a service worker: not in v0.)

### Non-goals (v0)

Backend, accounts, uploads, analytics, 3D/splats, fal integration, DINO/Fourier/reaction-diffusion effects, the CLAHE-based looks (moiré fringes/engraved, topo engraving), face-detected crop, light theme, animation export, batch processing, i18n. Several of these are planned for later (section 7); the architecture must not block them, but v0 does not build for them.

## 2. Architecture

```mermaid
flowchart LR
  F[File] --> D[decode + EXIF orient]
  D --> C[user crops]
  C --> W
  subgraph W[Signals worker]
    DE[Depth Anything V2 Small] --> N[normalise]
    MM[MODNet mask]
  end
  W -->|RawSignals| DV[derive worker<br/>eq, detail, scene fields]
  DV --> R[WebGL2 renderer<br/>always 1024 off-screen]
  P[effect + params<br/>UI state] --> R
  R -->|mipmapped downscale| V[preview + avatar circles]
  R --> X[export PNG]
```

- **Two expensive steps happen once per photo** (model inference, and the CPU "derive" step that needs sorts and blurs). Both run in Web Workers.
- **Effects are pure per-pixel functions** of the derived fields, so they are fragment shaders. Changing a slider re-runs only the shader: instant.
- **Three modules, one direction of data flow.** `signals` produces `RawSignals`; `effects` + `render` turn them into derived fields and pixels; `ui` owns state and calls both through the small APIs below. Nothing else crosses the boundaries.

## 3. Contracts (the only shared code)

Extracted into `app/src/core/` from the working M1 walking skeleton (so they are tested by real code before anyone builds on them). Changing them after M1 needs a note in the PR and an update here.

```ts
// core/signals.ts
export const REF_SIZE = 1024; // all effect parameters are in pixels of a 1024 x 1024 image

export interface CropBox { x: number; y: number; size: number } // in source-image pixels, square

export interface RawSignals {
  size: number;               // square side in px, REF_SIZE in v0
  image: Uint8ClampedArray;   // RGBA8, size*size*4, the cropped photo
  depth: Float32Array;        // size*size, 0..1, bigger = closer, robust-normalised over the crop (p1..p99.5)
  mask: Float32Array;         // size*size, 0..1 subject alpha
  meta: { depthModel: string; maskModel: string; backend: 'webgpu' | 'wasm'; ms: number };
}

// core/effects.ts
export type ParamValue = number | string | boolean;
export interface Condition { param: string; in: string[] } // another (select) param has one of these values
export interface Unit { short: string; long: string }        // appended to readouts: ' px' / ' pixels', '°' / ' degrees'
interface ParamBase {
  id: string;
  label: string;
  when?: Condition[]; // shown/used only when every condition holds (M3: was a single condition)
}
export type Param = ParamBase & (
  | { kind: 'number'; min: number; max: number; step: number; default: number; unit?: Unit }
  | { kind: 'color'; default: string } // '#rrggbb'
  | { kind: 'select'; options: { value: string; label: string }[]; default: string }
  | { kind: 'boolean'; default: boolean });

export interface Preset { id: string; label: string; params: Record<string, ParamValue> } // only what differs from the defaults

export interface EffectInfo {   // metadata only: what the UI needs to build controls
  id: 'depth' | 'moire' | 'bands' | 'topo';
  label: string;
  params: Param[];              // Param.default = the default look (the only source of defaults)
  presets: Preset[];            // presets[0] is the default look, with params {}
}

// core/renderer.ts
export type EffectId = EffectInfo['id'];
export type Params = Record<string, ParamValue>;

// One WebGL2 context per renderer, bound to the preview canvas it was created with.
// Every render happens at REF_SIZE off-screen; everything else is a downscale of that one image.
export type CreateRenderer = (canvas: HTMLCanvasElement) => Renderer; // throws WebGL2Unavailable
export interface Renderer {
  setSignals(raw: RawSignals): Promise<void>;          // derive (worker) + texture upload
  render(effect: EffectId, params: Params): void;      // renders at REF_SIZE, draws a downscale into the canvas
  toBitmap(size: number): Promise<ImageBitmap>;        // downscale of the last render (avatar rail)
  exportPNG(size: number): Promise<Blob>;              // last render as PNG, size <= REF_SIZE
  dispose(): void;
}

// core/signals-api.ts (worker facade, implemented in signals/)
export interface SignalsApi {
  decode(file: File): Promise<ImageBitmap>;   // EXIF-oriented, long side <= 2048
  compute(bitmap: ImageBitmap, crop: CropBox, onProgress: (p: Progress) => void, signal?: AbortSignal): Promise<RawSignals>;
}
export type Progress =
  | { stage: 'download'; model: string; loaded: number; total: number }
  | { stage: 'depth' | 'mask'; done: boolean }
  | { stage: 'backend'; backend: 'webgpu' | 'wasm' };   // M1 addition, see below
```

M3: `Param.when` is a list of conditions that must all hold (always an array, so code reading it has one shape), and a condition reads the controlling param's *effective* value: a param that does not apply counts as its default (`core/params.ts` `effectiveParams`, which is also what the shader sees). Controllers are declared before the params they control. This lets moiré say "style is classic or radial, and ink is ramp" for `ink2` and `inkMid`. Number params gained an optional `unit` (moiré `lambda` px, `angle` degrees), which the UI's readouts and `aria-valuetext` read. `validateValue` snaps numbers to the `step` grid (counted from `min`) as well as clamping them; every default and preset value already sat on its grid (`effects/meta.test.ts`).

M1: `Progress` gained `{ stage: 'backend' }`, sent before each attempt (again on the WASM fallback), so the processing screen can say "slower mode" while the user waits instead of after the result. Aborting `compute()` now rejects with `Cancelled` at once, even during the model download; the worker finishes loading in the background and the next `compute()` reuses the models.

Rules that go with the types:
- **Copy, never transfer.** No module transfers (detaches) an `ArrayBuffer` or `ImageBitmap` it received from another module. A worker that needs data gets a copy (structured clone).
- **Effect metadata is data.** `EFFECTS: EffectInfo[]` lives in `effects/meta.ts`, owned by the effects module. The UI never imports it directly: `main.tsx` passes it in as a prop, like the signals API and the renderer.
- **Dev routes.** `main.tsx` also handles `?fixture=<name>` (skip upload, load a fixture), `?dev=signals` (depth + mask viewer with timings) and `?parity=1` (parity test page).

Fixtures (`app/fixtures/<name>/`) implement `RawSignals` on disk so effects and UI work never wait for the models. See [foundation.md](foundation.md#5-fixtures).

## 4. Key decisions

| Decision | Choice | Why |
|---|---|---|
| Rendering | WebGL2 fragment shaders, always at 1024 off-screen, then downscaled | Effects are per-pixel maths; WebGL2 runs everywhere incl. headless CI. One render size means preview, avatar rail and export can never disagree, and shaders need no scaling maths. No WebGL2: clear message, no fallback. |
| ML runtime | transformers.js 4.3.2 (exact pin, model revisions pinned), WebGPU with WASM fallback | Mature, caches models, ONNX models already published. Falls back to WASM when WebGPU is missing **or fails**, by starting a fresh worker (a failed WebGPU session poisons transformers.js in that worker). Weights per backend chosen by rendering, not by correlation: see [signals.md](signals.md#2-runtime-details). |
| Depth model | Depth Anything V2 Small (Apache-2.0), 518 px only | Licence-clean and fast (~0.16 s on WebGPU). Large (used in the lab) is CC-BY-NC. M0: same look at avatar size, slightly smoother face at full size; a 1036 second pass adds nothing visible for 8-10x the cost. |
| Mask model | MODNet (Apache-2.0, 13 MB fp16) | Small and reliable in the browser; M0: IoU >= 0.99 vs the lab's BiRefNet, no visible difference at avatar size. Needs `preferredLayout: 'NCHW'` on WebGPU (onnxruntime-web Conv bug). BiRefNet-lite (MIT, better hair): later. |
| Crop | `react-easy-crop`, starts as a top-centred square | The user adjusts it anyway. Face detection would add a third ML dependency and ~10 MB of wasm for a suggestion: after v0. |
| Normals / detail | Derived from depth, no normals model | Marigold is too heavy for the browser. M0: depth normals are a fair stand-in for band shading; detail uses a subject-only high-pass (the plain one did nothing). |
| State | React state + one reducer, URL hash for effect + params | Small state; no library needed. |
| Hosting | GitHub Pages, models from the Hugging Face CDN | Static, free; Pages cannot hold large weights. No COOP/COEP on Pages, so WASM runs single-threaded (~4 s warm): acceptable as fallback. |
| Build order | Walking skeleton first, then two parallel sessions | One thin path (upload to export, moiré only) proves the models, the contracts and the deploy with real code. Parallel work starts only on top of something that runs. |
| Tests | Vitest (units), Playwright (e2e + parity vs Python goldens, Chromium) | Parity tests give an objective target for each shader path. |

## 5. Milestones

| | Where | Output | Done when |
|---|---|---|---|
| **M0 de-risk** (done 2026-11-29) | main session + 2 sessions | (1) `explore/m0_small.py`: a sheet comparing the lab recipe (DA-V2 Large + BiRefNet + Marigold) with the app recipe (DA-V2 Small + MODNet + depth-derived detail), plus columns for Small 518-only and Small q8, for moiré sunset, bands, topo on 3 photos. (2) A half-day browser spike: one HTML page running both models through transformers.js on the laptop and a phone, with timings and whether WebGPU survives. | user accepts the app look; 518-only vs two-scale decided; phone path known |
| **M1 walking skeleton** | main session | repo + scaffold, CI, Pages deploy; upload, crop, depth + mask in a worker, derive, moiré classic (sunset), export PNG, deployed and working end to end. Then: contracts extracted into `core/`, `effects/meta.ts` for all effects, 2 public-domain fixtures + goldens, `tools/export_fixtures.py`, `?fixture=` route | the deployed page turns a real photo into the sunset moiré, also on one iPhone and one Android phone; CI green incl. WebGL2 smoke test and one parity test |
| **M2 parallel** | 2 sessions in own worktrees, main session alongside | effects session: `src/effects/`, `src/render/` (all 16 presets, parity); UI session: `src/ui/` (editor, controls, avatar rail, export dialog, URL). Main session: signals hardening (cancel, typed errors, `?dev=signals`) | each meets its spec's acceptance list against fixtures |
| **M3 integrate** | main session | wiring, e2e test, perf pass, README (demo GIF, decisions and trade-offs with the M0 sheet on public-domain portraits, licences), launch | v0 definition of done below |

Ownership during M2: a session edits only its own folders (plus its own tests). `core/`, CI and shared config belong to the main session; if a session needs a contract change it says so in its report instead of editing `core/`.

## 6. v0 definition of done

- All four effect families with their presets; moiré sunset is the default.
- Parity tests pass for every shader path against Python goldens (tolerances in [effects.md](effects.md#parity)).
- Real-photo flow works in current Chrome, Edge, Safari and Firefox on desktop, and on a phone (iOS Safari and Chrome Android), with WebGPU or the WASM fallback.
- Cold start (models not cached) under 60 s on a mid laptop with 50 Mbit/s; warm signals under 6 s with WebGPU; slider change under 16 ms per frame at preview size.
- Accessibility: one Lighthouse run >= 95 recorded in the README; keyboard-usable; respects `prefers-reduced-motion`.
- CI: typecheck, lint, unit, build, Playwright; deploy on push to `main` (M1: once CI is green for that push).
- README: demo GIF, what it does, privacy statement (the photo never leaves the device; model files download from Hugging Face), architecture diagram, a short decisions and trade-offs section with the M0 comparison sheet, model licence table, how to run the lab.
- No personal photos or derived images anywhere in git history.

## 7. After v0 (not now)

Specified (2026-11-30): [engine.md](engine.md) (subject modes Person, Whole scene and Object; TEED edges, DINOv2 features, Fourier and relief fields; the engine; the look metadata contract; the model library; milestones M5 to M8), [looks.md](looks.md) (23 lab looks and the two ink looks), [local.md](local.md) (local package and CLI). The list below is the original v0 backlog; Bayer dither, Fourier phase, DINO colour and BiRefNet are now in those specs, the CLAHE looks are an owner question there.

The CLAHE-based looks (moiré fringes and engraved, topo engraving), a deliberate "glitch" style (M0 found that quantised or half-precision depth shatters contours in a way that looks good on its own; reproduce it on purpose with structured noise rather than by shipping bad weights), face-detected crop suggestion, light theme, more effects from the lab (Bayer dither, Fourier phase, DINO colour, reaction-diffusion), animated moiré (phase drift) exported as GIF/MP4, BiRefNet-lite "HQ mask", optional fal features with the visitor's own key (PATINA normals, 3D), a gallery of example outputs, an embeddable "shuffle my avatar" card.

## 8. Open questions

1. Repo name and visibility (public on GitHub?) and code licence (proposal: MIT).
2. Public-domain test portraits for fixtures, goldens and the README (proposal: 3 from Wikimedia Commons, licence recorded per file).
3. ~~M0 outcome~~: settled 2026-11-29 (518-only, no q8, weights per backend); see `research/M0.md` and `spikes/browser-models/REPORT.md`.
