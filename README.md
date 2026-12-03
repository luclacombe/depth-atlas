# Depth Atlas

**Neural depth maps and real-time shaders that redraw any photo.**

Open a photo and redraw it from what small neural networks see in it: its depth, the person or object in front, its edges, what each patch of it shows. Each of 29 looks is a fragment shader over those fields, with its formula on screen and every parameter a slider. Everything runs in your browser.

Built with TypeScript, React, Vite and Tailwind; ML inference with ONNX Runtime Web (WebGPU, or WASM as a fallback); rendering with WebGL2 shaders; a Python reference implementation for testing; a command line for scripts and agents. A static site on GitHub Pages.

**Live: [luclacombe.github.io/depth-atlas](https://luclacombe.github.io/depth-atlas/)**

![The editor: the look rail, the preview with its field tabs, and the inspector with the look's formula, presets and parameters](docs/img/editor.webp)

## What it does

1. The home page shows every look on a sample portrait, before you upload anything (static images: browsing downloads no model).
2. You open a photo and adjust a square crop.
3. The first time, a screen shows the pipeline running: each field appears as soon as it exists (the photo, depth, mask, equalised depth, normals, then what the look needs), next to the list of steps. A photo whose models are cached opens the editor directly.
4. In the editor you pick a look, a preset, and tune it. The preview redraws on every slider move.

| Family | Looks | Draws from |
|---|---|---|
| Depth | Depth, Normals, Relief | the depth map and its surface normals |
| Lines | Moiré, Bands, Topo, Terrain, Moiré engraved, Topo engraving | gratings and contour lines that follow the depth |
| Shading | Clay, Studio, Chrome, Foil, Scan, Engraved, X-ray, Glow | the normals, lit as a surface |
| Print | Bayer dither, Ink, Ink topo | the photo's tone and its edges (TEED) |
| Features | Features, Feature patches, Feature blocks, Feature clay, Feature moiré, Feature topo | DINOv2 patch features, as colours (their first three PCA components) |
| Fourier | Phase, Swap, Band-pass | the photo's spectrum (FFT) |

![All 29 looks on one portrait](docs/img/looks.webp)

**The editor.** Field tabs over the preview show what the look reads (`depth`, `eq`, `mask`, `normals`, and `edges`, `dino` or `spectrum` once computed), each named with the model it came from. The inspector shows the look's formula, with every slider labelled by the symbol it sets in it; its presets; the main parameters, with the rest one click away; **Randomise**, which draws from a 4-digit seed so a draw can be repeated; and Reset. Hold to compare shows the crop.

**Subject mode.** `person` (MODNet), `scene` (no mask: the whole frame) and, on desktops, `object` (BiRefNet_lite, which cuts out the main object of any photo). When a mode finds no subject, the editor says so and offers the others.

**Compose.** Two looks combined, shown as an equation, A + B = C: B gives its chroma, multiplies, or lies over A, everywhere, on the subject or on the background, with a mix α. In chroma mode the A tile shows only A's brightness and the B tile only B's colour, so you see what each one brings (moiré stripes coloured by DINOv2's regions, for example).

![Compose: moiré + features in chroma mode](docs/img/compose.webp)

**Recipe.** Everything needed to redraw the image on any photo, never the photo: as JSON, a link, a short code, or the command line that draws it (`npx depth-atlas render photo.jpg --recipe '<code>'`). Paste takes any of the four; Save keeps one under a name. The address bar follows the editor, and links from the first version still open.

**Models.** A library lists the five models with an example of what each produces, its size, licence and state, to download or delete. Depth, MODNet and TEED download without asking when first needed; DINOv2-small (44.4 MB) and BiRefNet_lite ask first, in the preview.

**Export** saves a square PNG at 1024, 512 or 460 px, named after the look and its preset (`depth-atlas-moire-sunset.png`), with a round preview for avatars.

### Privacy

- The photo never leaves your device. There is no backend, no upload and no analytics.
- The first photo downloads the depth and mask models from Hugging Face (about 60 to 110 MB, depending on the backend your device uses, plus the ONNX Runtime binary served by this site); other looks add TEED (0.2 MB) or, after you say yes, DINOv2-small (44.4 MB). The browser stores them, so later visits do not download them again, and the Models page deletes them. Hugging Face sees your IP address, as any CDN would.
- A Content Security Policy limits network access to this site and Hugging Face. A meta tag CSP does not reach a worker, so the model worker also wraps `fetch` with the same allowlist. A CI test on the production build fails on any request to another host.

## How it works

```mermaid
flowchart LR
  F[Photo file] --> D[Decode and EXIF orient]
  D --> C[Square crop]
  C --> S
  subgraph S[Signals workers, ONNX Runtime Web on WebGPU or WASM]
    DE[Depth Anything V2 Small]
    MM[MODNet or BiRefNet_lite mask]
    ED[TEED edges, DINOv2 features: when a look needs them]
  end
  S -->|depth, mask at 1024| DV[Derive worker: equalised depth, detail, normals, field groups]
  DV -->|float32 textures| R[WebGL2 fragment shader, always 1024 off-screen]
  P[Look, params, blend from the UI] --> R
  R -->|mipmapped downscale| V[Preview]
  R --> X[PNG export]
```

The expensive steps run once per photo, in Web Workers: model inference (WebGPU, with a WASM fallback) and the "derive" step, which needs sorts, blurs, percentiles and, for some looks, an FFT or a PCA (about 0.9 s for the base fields at 1024 on an Apple M3). An engine between the UI and the workers knows what each look needs and runs only that, once per photo and subject mode. Every look is then a per-pixel function of those fields, so it is a fragment shader, and a slider change only re-runs the shader (about 1 to 2 ms per frame on an M3).

| Folder (`app/src/`) | Role |
|---|---|
| `core/` | The contracts between modules: `LookInfo`, `Engine`, `Renderer`, `SignalsApi`, `ModelStore`, params and the recipe codec |
| `signals/` | Decode, crop, the model workers, backend choice and fallback |
| `engine/` | What each look needs, model runs and field groups once per photo and mode, readiness |
| `models/` | The model catalogue (pinned files, sizes, licences) and the browser's model store |
| `render/` | Derive step (`derive.ts`, `derive.worker.ts`, `fields/`) and the WebGL2 renderer (`renderer.ts`) |
| `effects/` | Look metadata (`meta.ts` and `families/`: params, presets, formulas as data), params to uniforms, GLSL shaders |
| `ui/` | Home, crop, first run, editor, compose, recipe panel, model library; controls generated from the look metadata |

Data flows one way: `signals` produces depth and masks, the `engine` turns them into fields through `render`, `effects` turn fields into pixels, and `ui` holds the state and calls the engine through the interfaces in `core/`. The full spec is in [docs/spec/](docs/spec/README.md); the renderer has its own map in [app/src/render/README.md](app/src/render/README.md).

## Decisions and trade-offs

Every effect amplifies small local errors in the depth map: the moiré phase spans about 11 cycles over a face, and topo draws contours of a histogram-equalised field. So the model choices below were made by **rendering the effects**, not by correlation scores. A depth map with a Pearson correlation of r = 0.9999 against the reference can still break the topo lines. (fp16 and q8 are half-precision and 8-bit quantised weights; IoU measures how well two masks overlap, 1.0 being identical.) Timings are Chrome on one Apple M3 laptop. Evidence: [research/M0.md](research/M0.md) (Python, on the exact ONNX files the browser loads) and [spikes/browser-models/REPORT.md](spikes/browser-models/REPORT.md) (the browser spike, Chrome on an Apple M3).

![Depth weight precision on the same portrait: WebGPU fp32 and WASM fp16 give clean contours; WebGPU fp16 fragments the topo lines and q8 shatters both looks](docs/img/depth-precision.webp)

*Rendered with the Python reference from the browser's own depth outputs (topo mono and moiré sunset, face at 1:1); only the depth weights differ.*

| Decision | Why |
|---|---|
| **Depth at 518 px only**, no second 1036 px pass | The two-scale merge gave no visible difference in the renders. The 1036 output is smoother, not sharper (0.83 to 0.91x the high-frequency energy of 518), and costs 8 to 10x the time and 1.8 to 2.9 GB of GPU-process memory. |
| **No q8 weights** for either model | Quantised depth still correlates at r 0.997 to 0.999 on the public test portraits, yet moiré turns to speckle and topo lines shatter on every one of them. Quantised MODNet lost the hair on one of them (mask IoU 0.81) and most of a face on a private test photo (IoU 0.27). |
| **WebGPU: fp32 depth. WASM: fp16** | fp16 on WebGPU computes in half precision: r = 0.9999, but topo contours fragment on the face (image above). The WASM path upcasts fp16 weights, so its output equals fp32 at half the download (47 MB instead of 94.5 MB). Warm depth inference: 0.16 s on WebGPU, 2.8 s on single-threaded WASM. |
| **Fallback by replacing the worker** | On any WebGPU error (a failed load or a failed inference) the app terminates the model worker and starts a fresh one on WASM for the rest of the session, which reloads only the sessions the failing call needs. Starting clean avoids reasoning about what a failed WebGPU session left behind, and a terminated worker is the only way ONNX Runtime gives its GPU memory back; BiRefNet gets the same treatment on its own worker. |
| **MODNet with `preferredLayout: 'NCHW'` on WebGPU** | Under the default layout, onnxruntime-web computes one 3x3 convolution with 99 input channels wrong, and the mask drops to IoU 0.64 to 0.80. Bisected to that single layer and reproduced with a one-layer model. |
| **Single-threaded WASM** | GitHub Pages cannot send the COOP/COEP headers that WASM threads need. Warm signals take about 4 s on the fallback instead of about 1 s: acceptable for a fallback, and no extra service worker to maintain. |
| **Always render at 1024**, then downscale | The preview, the compose tiles and the export are all downscales of one image, so they can never disagree, and no shader needs scaling maths. |
| **float32 textures**, read with `texelFetch` | With half floats, the equalised depth near 1 moves in steps of about 0.0005, which is 0.03 contour cycles at 60 lines and visibly wobbles topo lines. |
| **A Python reference and golden images** | `explore/appref/` ports the original Python lab code (regression-tested against it on private photos that are not in the repo), with the browser's model recipe, and renders golden images from the quantised fixture data (the test portraits stored as depth and mask files). Playwright compares each shader path with its golden. Observed: blurred mean error at most 0.003/255 per channel (0.013 for the 30 degree grating); in the unblurred 512 px renders, at most 44 of 262,144 pixels differ by more than 8 levels. The limits (mean 0.25/255, p99 2/255, 200 pixels) were tightened from the first draft because one wrong constant (moiré detail at 0.10 instead of 0.12) still passed at 3/255. |
| **Exact maths where the lab sits on a boundary** | At a wavelength of 5 px, whole sub-pixel rows fall exactly on a grating edge, where float64 `sin` returns ±1e-16 with a random sign (on one fixture, 205 of 1024 pixel rows were decided at random). Both the shader and the reference test gratings with `0 < fract(x) < 0.5` instead, so the goldens test the port, not rounding luck. |

## Testing and CI

| What | Tool | Where it runs |
|---|---|---|
| Typecheck, lint (no warnings allowed), Prettier | `tsc`, ESLint, Prettier | CI (pushes to `main` and pull requests) |
| Unit tests: derive maths against vectors exported from Python, params, recipes and links, image preprocessing, look metadata, the engine, the model store, UI components, session and reducer | Vitest | CI |
| WebGL2 smoke test, parity against the Python goldens, the engine on every look, WebGL context loss, the app end to end (home, first run, every look and preset, field tabs, compose, recipes, the download question, export, 360 px) | Playwright, headless Chromium with SwiftShader WebGL2 | CI |
| Production build with its CSP, Hugging Face stubbed: CSP present, no request to another host, the worker allowlist, the error path | Playwright | CI |
| `render()` timing and parity on a real GPU | Playwright with installed Chrome (`app/tests/parity/gpu.config.ts`) | locally |
| Real models with WebGPU (`npm run test:real`), and the `?dev=signals` page (depth and mask with timings on any device; depth r and mask IoU against the fixtures on the dev server) | Playwright, browser | locally |
| Python reference against the lab code, derive maths, preprocessing against the Hugging Face processor | pytest (`explore/tests/`) | locally (CI runs no Python and downloads no models) |

Deploy: `deploy.yml` runs after CI passes for a push to `main` (or by hand), builds the exact commit CI tested and publishes it to GitHub Pages. Actions are pinned to commit SHAs.

Lighthouse 12.8 (2026-12-02, the production build served locally): the home page scores 87 to 89 for performance on mobile (simulated slow 4G; three runs; the wait is the main script, not the hero image) and 100 on desktop, and 100 for accessibility, best practices and SEO on both; the editor (a snapshot on the fixture route, mobile and desktop) scores 100 for accessibility and best practices. In installed Chrome on WebGPU (Apple M3), from Continue on the crop to the drawn editor (the first-run screen included): 7 to 11 s with empty caches on a fast connection (about 120 MB downloaded), 3.3 s for another photo in the same session, 4.4 to 4.9 s after a reload with the models cached (two runs). Switching looks takes 90 to 240 ms; changing the compose mode redraws in 36 ms.

Browsers checked on the live site (upload, every effect, export), all with no errors: Chrome 158 and WebKit 27.2 (the engine behind Safari, run headless through Playwright) on WebGPU; Firefox 161 on WebGPU with a window and on WASM headless (headless Firefox has no GPU adapter, so the app falls back as designed). Their exports of the same look match Chrome's apart from scattered pixels on stripe edges (GPU rounding). Edge shares Chrome's engine. On a phone: Brave on an iPhone (every iOS browser runs on Apple's WebKit) worked end to end. Android is not checked yet.

## Using it from an agent

The `depth-atlas` package puts the app and a command line on your machine, so a script or an AI agent can draw photos the same way you do in the browser. It needs Node 22 or later and an installed Chrome or Edge (the command starts it headless; it never downloads a browser). The models are downloaded once, by you, never by `render`:

```bash
npx depth-atlas models pull da-v2-small   # depth, 149 MB (both backends' files)
npx depth-atlas models pull modnet        # person mask, 39 MB
npx depth-atlas looks --json              # every look, param (range, step, options, default) and preset
npx depth-atlas render --help             # every command's --help is generated from the same data
```

Every command takes `--json`: stdout is then one JSON document with a `schemaVersion` (errors too) and logs go to stderr as JSON lines. Exit codes: 0 ok, 2 bad arguments, 3 a model is not installed, 4 download failed, 5 image not readable, 6 no browser, 7 out of memory, 1 anything else. The image is the web app's export: same engine, same shaders, same models.

**1. Draw a look.** The output holds the recipe as drawn, every param resolved, which `--recipe` and the app's Paste both accept. `crop` and `image` are in pixels of the photo as the app decodes it (long side at most 2048); without `--crop` you get the app's top-centred square.

```bash
npx depth-atlas render photo.jpg -o moire.png --look moire --preset sunset --json
```

```json
{
  "schemaVersion": 1,
  "png": "/home/you/work/moire.png",
  "recipe": {
    "v": 1,
    "subject": "person",
    "a": {
      "look": "moire",
      "preset": "sunset",
      "params": {
        "style": "classic",
        "lambda": 5,
        "Ks": 11,
        "kd": 0.12,
        "Kb": 6,
        "tilt": 0.015,
        "angle": 0,
        "bgDim": 0.35,
        "inkMode": "ramp",
        "ink0": "#c2366e",
        "ink1": "#ff8a3d",
        "ink2": "#ffe6c2",
        "inkMid": 0.5,
        "bg": "#0d1117"
      }
    }
  },
  "subjectFound": true,
  "size": 1024,
  "crop": [322, 0, 1404],
  "image": [2048, 1404],
  "models": ["da-v2-small", "modnet"],
  "backend": "webgpu",
  "ms": 2673
}
```

**2. Parameters are checked strictly.** The web app clamps a bad value; the command refuses it and says what is allowed, so an agent learns the real bounds (`--set key=value` can repeat, `--params-json '{...}'` takes several at once):

```bash
npx depth-atlas render photo.jpg -o tuned.png --look moire --set lambda=2 --json   # exit code 2
```

```json
{
  "schemaVersion": 1,
  "error": {
    "code": 2,
    "message": "invalid params for moire:\n- lambda: 2 is out of range 3..10 step 0.1; nearest valid value 3"
  }
}
```

**3. Compose two looks from a recipe.** `--recipe` takes a JSON file, an app link or the code from the app's recipe panel, and replaces `--look`, `--preset`, `--set`, `--params-json` and `--subject`. Here A is moiré, B is topo, blended by chroma where the subject is (`jq -c` only trims the output to fit this page):

```bash
npx depth-atlas render photo.jpg -o both.png --size 512 --crop 322,0,1404 --json \
  --recipe '{"v":1,"subject":"person","a":{"look":"moire","preset":"sunset"},"b":{"look":"topo","preset":"mono"},"mix":0.6}' \
  | jq -c '{png, recipe: (.recipe | {a: (.a | {look, preset}), b: (.b | {look, preset}), mode, where, mix}), size, crop, image, models, backend, ms}'
```

```json
{"png":"/home/you/work/both.png","recipe":{"a":{"look":"moire","preset":"sunset"},"b":{"look":"topo","preset":"mono"},"mode":"chroma","where":"subject","mix":0.6},"size":512,"crop":[322,0,1404],"image":[2048,1404],"models":["da-v2-small","modnet"],"backend":"webgpu","ms":2981}
```

These were run on an Apple M3 with Chrome on WebGPU, on the CC0 portrait in `tools/portraits/` (paths shortened). `ms` is the time in the page, from decoding the photo to the PNG. Without a GPU the models run on WASM and the shaders on SwiftShader: slower (about 2.5 times here) and not bit for bit the same picture, because the WASM depth model is the fp16 file. A missing model exits 3 and names the command that installs it (`depth-atlas models pull <id>`). `DEPTH_ATLAS_HOME` moves the model folder; `DEPTH_ATLAS_BROWSER_ARGS` adds flags to the browser (for example `--no-sandbox` as root in a container).

## Run it locally

The app needs Node 24 (`.nvmrc`):

```bash
cd app
npm ci
npm run dev                      # http://localhost:5173
npx playwright install chromium  # once, for the browser tests
npm run check                    # typecheck, lint, unit tests, build, Playwright
```

URL routes:
- `?fixture=a` or `?fixture=b` (dev server only): "Open a photo" opens a stored test portrait, with no upload and no models. `&delay=1500` slows each step (to see the first-run screen); `&models=none` starts with DINOv2 and BiRefNet absent (to see the download question).
- `?object=1` offers object mode (BiRefNet_lite, desktop only) for one page load when `OBJECT_MODE` in `app/src/main.tsx` is off (it is on).
- `?dev=looks` runs every look on the engine with timings (also on the live site, to try looks on a phone).
- `?parity=1` (dev server only) is the page the parity tests drive.
- `?dev=signals` shows depth and mask with timings and the backend used. It also works on the live site, as the check for a new device.

### The Python lab (`explore/`)

`explore/` is where the looks were first designed, and `explore/appref/` is the reference implementation the shaders are tested against. It is a [uv](https://docs.astral.sh/uv/) project (Python 3.12 or later; the first `uv run` installs PyTorch and the other lab dependencies, a large download):

```bash
cd explore
HF_HUB_DISABLE_XET=1 uv run python -m pytest -q   # some tests fetch pinned models; tests that need private photos skip
cd ..
HF_HUB_DISABLE_XET=1 uv run --project explore python tools/export_fixtures.py tools/portraits/outdoor-fishmonger.jpg b --examples
```

`tools/export_fixtures.py` rebuilds a fixture and its goldens with the same models and revisions as the browser (see [app/fixtures/README.md](app/fixtures/README.md)).

The original lab scripts use larger models locally, and **not all of them are licensed for commercial use**. They are for exploration only; the app ships only the five models listed under Licences below.

| Lab model | Used for | Licence |
|---|---|---|
| [Depth Anything V2 Large](https://huggingface.co/depth-anything/Depth-Anything-V2-Large-hf) | depth (`extract.py`, `extract2.py`) | CC-BY-NC-4.0 (non-commercial) |
| [Marigold Normals v1-1](https://huggingface.co/prs-eth/marigold-normals-v1-1) | surface normals (`extract2.py`) | OpenRAIL++ |
| [BiRefNet portrait](https://huggingface.co/ZhengPeng7/BiRefNet-portrait), through rembg | subject mask (`extract.py`) | MIT |
| [YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) | face box for the lab's crop | MIT |
| [DINOv2 base](https://huggingface.co/facebook/dinov2-base) | feature colour experiments (`round2.py`, `weird.py`) | Apache-2.0 |

A few scripts (`fal_*.py`, `moire_fal*.py`) call hosted models on fal.ai with your own API key.

## Licences of the models and ML runtime the app ships

| Component | Licence | Source |
|---|---|---|
| Depth Anything V2 Small (ONNX) | Apache-2.0 | [onnx-community/depth-anything-v2-small](https://huggingface.co/onnx-community/depth-anything-v2-small) |
| MODNet (ONNX) | Apache-2.0 | [Xenova/modnet](https://huggingface.co/Xenova/modnet) |
| TEED (ONNX) | MIT | [Shaboomi/teed-onnx](https://huggingface.co/Shaboomi/teed-onnx), served from the project's mirror [depth-atlas/depth-atlas-models](https://huggingface.co/depth-atlas/depth-atlas-models) |
| DINOv2-small (ONNX) | Apache-2.0 | [onnx-community/dinov2-small](https://huggingface.co/onnx-community/dinov2-small) |
| BiRefNet_lite (ONNX, object mode) | MIT | [jiabins0303/birefnet-lite-1024-webgpu](https://huggingface.co/jiabins0303/birefnet-lite-1024-webgpu), [studioludens/birefnet-lite-512](https://huggingface.co/studioludens/birefnet-lite-512), served from the project's mirror [depth-atlas/depth-atlas-models](https://huggingface.co/depth-atlas/depth-atlas-models) |
| onnxruntime-web | MIT | [onnxruntime-web on npm](https://www.npmjs.com/package/onnxruntime-web) |

Model revisions are pinned by commit hash ([app/src/models/catalogue.ts](app/src/models/catalogue.ts)). Every build also writes [licences.txt](https://luclacombe.github.io/depth-atlas/licences.txt) (linked from the home page): the model licences and the licence text of each of the 45 npm packages bundled into the site.

## Credits

Test portraits from Wikimedia Commons ([tools/portraits/SOURCES.md](tools/portraits/SOURCES.md)):

- [Fishmonger smiling](https://commons.wikimedia.org/wiki/File:Fishmonger_smiling.jpg) (fixture `b`) by Commons user Wilfredor, CC0 1.0. All images in this README are made from this photo.
- [An official NASA portrait on a plain background](https://commons.wikimedia.org/wiki/File:Kjell_Lindgren_Official_NASA_Portrait_in_2021_%28cropped%29.jpg) (fixture `a`), NASA, public domain.
- [An official NASA portrait with glasses](https://commons.wikimedia.org/wiki/File:Christina_M._Hammock_portrait.jpg), NASA, public domain.

The two NASA portraits are used only for tests (fixture `a`, the browser spike), never in promotional images. Their use implies no endorsement by NASA.

## Licence

[MIT](LICENSE), copyright luclacombe.
