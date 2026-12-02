# Local version: design proposal

Status: proposal, 2026-11-30, with the owner's answers (section 11). Not built. Phase 1 (catalogue, store) is now a build spec in [engine.md](engine.md) section 7, which replaces sections 6 and 7 below where they differ; phase 2 (sections 8 and 9) is buildable as written here with the changes marked **M5**. Written for the owner (decisions) and for the UX session (screens).

The owner's request: a simpler web version, plus a local version that is easy to install, with a model selector (examples of what each model does), download, delete, and later a CLI that AI agents (Claude, Codex) can drive.

## 1. Recommendation

**No Docker, no desktop app. Build one web app with a model library, then ship the local version as one npm command that serves that same app and adds a CLI.**

1. **Phase 1, model library in the web app.** The site gets a "Models" screen: a catalogue with size, licence and example renders per model, download with progress, delete, used space. Models live in the browser's Cache API, where transformers.js already puts them today. This works the same on the hosted site and on a local copy. Every model that runs in a browser (ONNX, WebGPU or WASM) is covered here, and the measurements below show that browsers hold 1.5 GB without trouble.
2. **Phase 2, `npx depth-atlas`.** A small Node package that (a) serves the same built app on `127.0.0.1`, with model files kept as plain files on disk instead of in the browser, and (b) is also a CLI: `looks --json`, `models list | pull | rm`, `render photo.jpg --look moire --preset sunset -o out.png`. The CLI renders by driving the real app in headless Chrome, so its PNG is the same image the web app exports.
3. **Phase 3, only if the model spike picks a model worth it: a Python helper** for models a browser cannot run (PyTorch, for example Marigold normals). `serve` starts it on demand through `uv`, which installs PyTorch the first time. It runs natively on the host, so it gets the Mac's GPU (MPS) or an NVIDIA GPU (CUDA).

Why, in plain terms:

- **The browser is already the best runtime we have.** It reaches the GPU on macOS (Metal), Windows (D3D12) and Linux (Vulkan, where Chrome supports it) through WebGPU, with no driver setup, and it is what the hosted site already uses. A local install only adds something for the cases a browser cannot do: models too heavy or not convertible to ONNX, models whose licence keeps them off the hosted site, files on disk, and a command line.
- **Docker gives containers no GPU on a Mac**, and the owner works on a Mac. Docker's own docs list GPU passthrough only for Windows (WSL 2) with NVIDIA, and Docker's February 2026 post on Apple silicon says "there is no GPU passthrough for Metal in containers" ([Docker GPU support](https://docs.docker.com/desktop/features/gpu/), [Docker Model Runner on macOS](https://www.docker.com/blog/docker-model-runner-vllm-metal-macos/)). A PyTorch model in a container on a Mac runs on the CPU, which turns a one minute Marigold run into many minutes. For the browser models, Docker would only serve static files, which `npx` does with less to install.
- **One codebase.** The local version is the same `app/dist` built with one extra flag (models come from the local server instead of Hugging Face). The CLI imports the same effect and parameter definitions (`app/src/core/`, `app/src/effects/meta.ts`) and renders through the same shaders. There is no second renderer to keep in sync.
- **Small for a solo developer.** Phase 1 is one storage module and one screen. Phase 2 is a Node package of a few hundred lines on top of the existing build plus `playwright-core`. No installers, no code signing, no image registry, no CUDA base images.

## 2. What a local version adds over the hosted site

| Need | Hosted site with model library (phase 1) | Local package (phase 2 and 3) |
|---|---|---|
| Browser models (ONNX), including optional bigger ones | yes | yes, same app |
| Delete a model, see the space it uses | yes, in the app | yes, in the app and `models rm` |
| Models as real files you can see, back up, share between UI and CLI | no (browser storage) | yes |
| PyTorch models (diffusion normals and similar) | no | phase 3 |
| Non-commercial models (for example DA-V2 Large) | no, see section 5 | opt-in, the user downloads them |
| Command line for scripts and AI agents | no | yes |
| Works offline after setup | mostly (browser cache) | yes |

## 3. Options compared

"Stranger types" assumes nothing installed beyond a browser, plus whatever the column says.

| | (a) Web app with model library | (b) (a) plus local package (Node server, CLI, optional Python helper) | (c) Docker image | (d1) Native Python tool (`uv tool install`) | (d2) Desktop app (Tauri) |
|---|---|---|---|---|---|
| Stranger types | nothing: opens the URL. Locally: `npx depth-atlas serve` or any static server | `npx depth-atlas serve` (Node 22+). Python models: nothing more, `uv` is installed on first use after a prompt, or the user installs uv once | install Docker Desktop, then `docker run -p 127.0.0.1:5390:5390 -v depth-atlas:/models ghcr.io/luclacombe/depth-atlas` | install uv, then `uv tool install depth-atlas` | download a .dmg / .msi / .AppImage, accept OS warnings unless signed |
| GPU, macOS | WebGPU on Metal (Chrome, Safari 26+, Firefox) | same for browser models; Python models get MPS natively | none in containers (CPU only). Browser models still use the host browser's GPU, since they run in the browser, not the container | MPS natively | WKWebView: WebGPU in Safari 26+ engines |
| GPU, Windows | WebGPU on D3D12 | same; Python models get CUDA (NVIDIA) or CPU | NVIDIA only, through WSL 2 | CUDA or CPU | WebView2 (Chromium): WebGPU |
| GPU, Linux | Chrome WebGPU where supported, else WASM | same; Python: CUDA, ROCm builds, or CPU | NVIDIA through the Container Toolkit (`--gpus all`); AMD needs other images | CUDA, ROCm or CPU | WebKitGTK: WebGPU uneven, WASM fallback |
| Install size (before models) | 0 | package about 45 MB (app build 27 MB, `playwright-core` 14 MB, CLI). CLI needs Chrome or Edge installed, else the headless shell (206 MB). Python models add PyTorch: 580 MB on a Mac (measured in `explore/.venv`), several GB with CUDA | Docker Desktop (GBs), image about 200 MB for Node, several GB with PyTorch and CUDA | Python plus PyTorch (as left) plus a way to serve and render the app | 10 to 20 MB app, plus a Python sidecar for PyTorch models |
| Shares code with the hosted app | it is the hosted app | same `dist`, built with a local flag; CLI imports `core/` and `meta.ts` | same as (b) inside a container | needs Python glue around the TS app (server, render driver) | same frontend, plus Rust shell and IPC |
| Maintenance (solo junior dev) | low | medium: one Node package, npm publishing, one CI smoke test | high: image builds, multi-arch, registry, CUDA base image updates, Docker support questions | medium to high: two languages for the launcher, PyTorch wheel pain for every user | high: signing ($99 per year for Apple notarisation), per-OS installers, Rust toolchain, three WebView engines |
| Security | no server at all | server on 127.0.0.1 only, Host and Origin checks, per-run token, catalogue-only downloads, no paths from requests (section 8) | container isolation helps, but `-p 5390:5390` without `127.0.0.1:` exposes it to the network | as (b) | no open port if it uses IPC; signing matters |
| Verdict | **ship first** | **ship second** | no | no (Python only where Python is needed: phase 3) | no |

Notes:

- **Docker on macOS, checked 2026-11-30.** Docker's GPU page covers `--gpus` only "on Windows with the WSL 2 backend" with NVIDIA. Docker's own Apple silicon post (2026-02-26) runs vLLM-Metal natively on the host "because Metal GPU access requires direct hardware access and there is no GPU passthrough for Metal in containers". Podman with libkrun can forward Vulkan calls from a container to the Mac's GPU through MoltenVK ([Red Hat](https://developers.redhat.com/articles/2025/06/05/how-we-improved-ai-inference-macos-podman-containers)); that helps llama.cpp, not PyTorch, which has no Vulkan backend. So the claim holds.
- **Hosted site calling a local helper** (a cross-origin variant of (b)) is rejected: from Chrome 142, a public site that fetches `localhost` triggers a Local Network Access permission prompt ([Chrome](https://developer.chrome.com/blog/local-network-access)), and every browser treats it differently. The local helper only ever talks to the app served from the same local origin.
- **Why Node rather than uv for the launcher**: the app, its build and its parameter code are TypeScript; the CLI can import them directly. People who drive tools with AI agents almost always have Node. Python appears only for the PyTorch models, where it is unavoidable.

## 4. Browser storage (decides option (a))

### Measured, 2026-11-30, this Mac (Apple M3, 926 GiB disk, 221 GiB free)

Method: `spikes/local-storage/index.html` writes zero-filled "model files" as streams in 8 MiB chunks (100, 500 and 1536 MiB to the Cache API, the way transformers.js stores models; 500 MiB to OPFS), then calls `navigator.storage.estimate()`, `persist()`, deletes one entry, restarts the browser and clears everything. `spikes/local-storage/measure.mjs` drives it with Playwright, each browser with a fresh on-disk profile (a normal profile, not incognito, whose quota is memory based), served from `http://localhost:5390` (a secure context). Run: `PW_ROOT=<folder with Playwright> node spikes/local-storage/measure.mjs [chrome|webkit]`. Raw output: `spikes/local-storage/results.jsonl` (first Chrome run in full, then the clear and reload steps of a second run, then WebKit).

| Step | Chrome 158 (installed, headless and windowed gave the same numbers) | WebKit 27.2 (Playwright build, headless) |
|---|---|---|
| Reported quota, empty | 10.0 GiB | 19.2 GiB |
| `persist()` on a fresh profile | denied (`false`), no prompt | denied (`false`), no prompt |
| Write 100 MiB to Cache API | 0.2 to 0.3 s, ok | 0.15 s, ok |
| Write 500 MiB | 1.0 to 1.2 s, ok | 1.15 s, ok |
| Write 1536 MiB (one 1.5 GiB file) | 3.6 to 7.2 s, ok | 3.9 s, ok |
| Total 2.1 GiB stored, reported quota | 12.09 GiB (usage + 10 GiB) | 19.2 GiB |
| Write 500 MiB to OPFS (`createWritable`) | 0.6 to 1.4 s, ok | 0.6 s, ok; usage then reported as 18 GiB and quota as 38.4 GiB |
| Delete one cached file (`cache.delete(url)`) | usage drops by 500 MiB at once | usage unchanged until a browser restart |
| Restart the browser | everything still there | everything still there; usage now correct (2136 MiB) |
| Delete the whole cache (`caches.delete(name)`) | usage drops only after a page reload | usage unchanged after reload |

What this means:

- **1.5 GB of models fits in both engines without any prompt or error.** Writing is fast (200 to 400 MB/s); the download is the slow part.
- **`estimate().quota` is not the real limit in Chrome.** It reports usage + 10 GiB. That is Chrome's "predictable reported quota", which hides disk size from fingerprinting ([blink-dev PSA](https://groups.google.com/a/chromium.org/g/blink-dev/c/7q0YGQNVkjs)). The real per-origin limit is about 60% of the disk ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)). So the app cannot predict "not enough space"; it must handle `QuotaExceededError` when it writes.
- **`estimate().usage` is not reliable enough to show per model.** WebKit reports it late (only after a restart) and in jumps (18 GiB for 2.6 GiB of data during an OPFS write). Chrome lags after `caches.delete`. The app shows sizes from its own catalogue (bytes per file) and checks which files are present; `estimate()` is at most a "total used by this site" line.
- **Delete file by file** (`cache.delete(url)` for each of a model's files). That is immediate in Chrome and correct after restart in WebKit. Deleting a whole named cache is lazy.
- **`persist()` is denied on a fresh profile** in both. It is still worth calling (section 7): Chrome grants it to sites the user engages with (bookmarked, installed, frequently used), Safari to Home Screen web apps.
- Not measured: **real Safari** (needs `safaridriver` with "Allow Remote Automation", a user setting; the WebKit build's 19.2 GiB quota does not match Safari's documented 60% of disk, so Playwright's WebKit is probably classified as a non-browser app) and **Firefox** (not installed). Numbers for those come from the docs below.

### Documented limits (not measured here)

| | Per-site limit | Eviction | `persist()` |
|---|---|---|---|
| Chrome, Edge | about 60% of disk; all sites together 80% | under storage pressure, least recently used site first, unless persisted | granted or denied silently, from engagement |
| Safari 17+ (macOS, iOS) | about 60% of disk for browser apps, 15% inside other apps' web views; all sites together 80% | storage pressure, and **script-written data of a site with no user interaction in 7 days of browser use** (with tracking prevention on, the default) | granted silently by heuristics, for example Home Screen web apps ([WebKit](https://webkit.org/blog/14403/updates-to-storage-policy/)) |
| Firefox | best effort: the smaller of 10% of disk and 10 GiB per site group; persisted: up to 50% of disk | least recently used, unless persisted | **asks the user** with a prompt |

Sources: [MDN storage quotas](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), [WebKit storage policy](https://webkit.org/blog/14403/updates-to-storage-policy/).

Consequence: browser storage is fine for 100 MB to 1.5 GB of models, but it is a cache the browser may clear (Safari after a week away, any browser under disk pressure). The library must notice on start-up that a "ready" model is gone and say so plainly, and the re-download must be one click. Users who want models to stay put are the audience for the local package, where they are files on disk.

### Store choice: keep the Cache API

transformers.js 4.3.2 already caches every model file in the Cache API under the cache name `transformers-cache`, keyed by the full Hugging Face URL (`https://huggingface.co/{repo}/resolve/{revision}/{file}`; `env.cacheKey`, `env.remoteHost`, `env.remotePathTemplate` in its `src/env.js`). So the library needs no second store: "is it downloaded" is `cache.match(url)` for each file in the catalogue entry, "delete" is `cache.delete(url)` for each. OPFS would only pay off for resumable downloads of multi-GB files, which browser-tier models are not. Downside to accept: a download cut halfway restarts from zero (the Cache API stores a response only when it is complete).

## 5. Licences

The app's own MIT licence does not change in any of these cases; model licences apply to the model weights, separately. Quotes are from the licence texts; this is a reading of the text, not legal advice.

**Apache-2.0 models (today's two, and any like them).** Hosting, mirroring or downloading are all allowed with attribution and the licence notice. Today the site does not even redistribute them: the user's browser downloads them from Hugging Face, and `licences.txt` lists them.

**CC BY-NC 4.0 models (Depth Anything V2 Base and Large).** The grant is to "reproduce and Share the Licensed Material, in whole or in part, for NonCommercial purposes only" (section 2(a)(1)). "NonCommercial means not primarily intended for or directed towards commercial advantage or monetary compensation." "Share means to provide material to the public by any means or process that requires permission under the Licensed Rights."

| Case | Who copies the weights | What the licence text asks |
|---|---|---|
| The hosted site mirrors the weights (serves them from github.io) | the project Shares them | Sharing only for NonCommercial purposes, with the attribution of section 3(a) (creator, licence notice, link, and a note if modified: an ONNX conversion may count as Adapted Material, "derived from or based upon the Licensed Material"). The project would then have to stay non-commercial for as long as it serves them. **Avoid.** |
| The hosted site makes the user's browser download them from Hugging Face | Hugging Face distributes; the user's browser reproduces | The project copies nothing, but it offers the model as a feature of a public site to anyone, for any purpose. The licence text does not address an app that points to a model. **Avoid on the hosted site**: this is the "licence compatible with an MIT app" rule the owner already set for the web tiers. |
| The local package lets the user run `models pull da-v2-large` from Hugging Face to their disk | the user, who is then the licensee | The user may reproduce it for NonCommercial purposes. Depth Atlas ships only code and a catalogue entry (repo, revision, file hashes), never the weights. **Acceptable**, with the licence shown and an explicit opt-in (section 7). |

Two things the licence text does not settle, which the app must not claim either way: whether its NonCommercial condition reaches the **images produced** with the model (the text says nothing about outputs), and whether a given personal use (a profile picture on a work account, for example) is "primarily intended for commercial advantage". The app shows the licence name, a link to it and the NonCommercial definition, says the model is for non-commercial use, and leaves the judgement to the user.

**CreativeML Open RAIL++-M (Marigold normals, per its model card).** Distribution and hosting are allowed, including "for Third Party remote access purposes (e.g. software-as-a-service)", on conditions (section 4): pass the paragraph 5 use restrictions on to recipients, give them "a copy of this License", keep notices. Section 6: the licensor "claims no rights in the Output", and the user is "accountable for the Output". The use restrictions are in Attachment A of the licence the card links to; the model spike should record them. For the local package, where the user downloads from Hugging Face: show the licence link and require the same opt-in, since paragraph 5 asks to make users comply with the restrictions.

Catalogue rule that follows: every entry carries its licence, and the tier is partly decided by it (`commercialUse: false` means `local` tier only, opt-in).

## 6. Catalogue format

**M5:** superseded by the simpler build version in [engine.md](engine.md) section 7.1 (one file per variant, one model per task, no `python` runtime or `commercialUse` flag yet). This section stays as the design reasoning and the phase 3 direction.

One TypeScript file of data, `app/src/models/catalogue.ts` (pure data, like `effects/meta.ts`), shared by the web app, the local server and the CLI. Install state is never stored in it; it is computed by checking storage (section 7), so it cannot drift from what is really there.

```ts
/** What a model produces. Each kind feeds one field of the signals (normals would extend RawSignals). */
export type ModelTask = 'depth' | 'mask' | 'normals';

/** Where a model can run, which decides where it is offered. */
export type Tier =
  | 'web-default' // downloaded automatically on first use, as today
  | 'web-optional' // in the library on every version; the user chooses to download it
  | 'local'; // only in the local package: Python runtime, or a licence kept off the hosted site

export interface ModelFile {
  path: string; // inside the repo at `revision`, e.g. 'onnx/model.onnx'
  bytes: number; // exact size: shown to the user, checked after download
  sha256: string; // from the Hugging Face LFS pointer; checked after download
}

export type Runtime =
  | {
      kind: 'onnx-browser';
      // one file set per backend; the app downloads only the set for the backend this device uses
      variants: { backend: 'webgpu' | 'wasm'; dtype: 'fp32' | 'fp16'; files: ModelFile[] }[];
    }
  | {
      kind: 'python'; // run by the local helper (phase 3)
      entry: string; // helper module that runs it, e.g. 'marigold_normals'
      device: ('mps' | 'cuda' | 'cpu')[]; // tested devices
      files: ModelFile[];
      python: { requires: string[] }; // pinned pip requirements, e.g. ['torch==2.9.1', 'diffusers==0.36.0']
    };

export interface Licence {
  spdx: string; // 'Apache-2.0', 'MIT', 'CC-BY-NC-4.0', 'OpenRAIL++-M'
  url: string; // licence text at the pinned revision
  commercialUse: boolean; // false forces tier 'local' and an opt-in
  attribution: string; // the line for licences.txt and the library screen
  notes?: string; // e.g. 'Use restrictions in Attachment A apply'
}

export interface Example {
  input: 'fixture-b'; // the CC0 portrait; only public images ever
  effect: EffectId; // a look where this model makes a visible difference
  preset: string;
  image: string; // pre-rendered webp under app/public/models/, made offline by a tools/ script
  compareTo?: string; // model id rendered side by side, usually the current default for the task
  caption: string; // one line on what to look at, e.g. 'sharper contours along the jaw'
}

export interface ModelEntry {
  id: string; // stable, used in URLs and the CLI: 'da-v2-small', 'da-v2-base', 'marigold-normals'
  task: ModelTask;
  label: string;
  summary: string; // one or two plain sentences: what it is better or worse at
  tier: Tier;
  source: { repo: string; revision: string; upstream?: string }; // HF repo pinned by commit
  licence: Licence;
  runtime: Runtime;
  speed: { device: string; seconds: number }[]; // measured, e.g. { device: 'M3 WebGPU', seconds: 0.16 }
  peakMemoryGB?: number; // measured; used to warn on phones
  examples: Example[];
}

export const CATALOGUE: readonly ModelEntry[] = [/* filled from research/M4-effects-models.md */];
```

Rules: `id` and `source.revision` never change for an entry (a new revision is a new entry or a catalogue version bump with migration); sizes and hashes are written by a `tools/` script that reads the Hugging Face API at the pinned revision, never by hand; examples are rendered offline from the CC0 fixture so a user sees them before downloading anything.

## 7. States and flows (for the UX session)

**M5:** the build version is [engine.md](engine.md) section 7.2: the app downloads models itself (ONNX Runtime directly, transformers.js removed) into its own cache `depth-atlas-models-v1`, migrates v0's `transformers-cache` once, and drops the `unavailable` and `deleting` states (no model needs them yet). The flows below still describe what the user sees.

### Model states (per model, on this device)

| State | Meaning | Comes from |
|---|---|---|
| `unavailable` | cannot run here; carries a reason: `needs-local` (python or local-tier on the hosted site), `needs-webgpu` (no variant for WASM), `too-big-for-device` | catalogue + device check |
| `absent` | can run here, not downloaded | no file present |
| `downloading` | `{ loaded, total, file }`, cancellable | in progress |
| `ready` | every file present, sizes match | storage check |
| `failed` | `{ reason: 'network' \| 'quota' \| 'integrity' \| 'helper', retryable }` | last attempt |
| `deleting` | short, then `absent` | in progress |
| `evicted` | was ready last session, files now gone (the browser cleared them) | storage check vs a small "last seen ready" list in `localStorage` |

Partly present (some files) counts as `absent`; a new download fetches only the missing files. Shown per model: size of the variant this device would download, licence (with a clear mark when `commercialUse` is false), tier, speed, examples. Shown once: total space used by models (sum of catalogue sizes of `ready` models; `estimate().usage` only as a secondary total).

### Flows

1. **Browse.** The library lists models grouped by task. The current default per task is marked. Each card shows examples (side by side with the default) and sizes before any download.
2. **Download.**
   - Confirm sheet: size, licence. For `commercialUse: false` an explicit "I will use this model for non-commercial purposes only" checkbox; nothing is pre-ticked.
   - On the first optional download, call `navigator.storage.persist()`. Chrome and Safari answer silently; Firefox shows its own prompt, so the sheet says one line about why ("so your browser keeps the models").
   - Fetch each file with progress, store it under the exact URL transformers.js will request (so it finds it in its cache), verify size and sha256, then `ready`.
   - Cancel: abort the fetch, delete files of this model already stored. `QuotaExceededError` gives `failed: quota` with "free up disk space" wording, since the reported quota cannot predict it.
3. **Use.** In the editor, one model choice per task (only `ready` ones, plus the default, which downloads on first use as today). Changing it recomputes the signals for the current photo. The choice goes into the share link only as a model id; opening a link with a model that is not ready offers the download or falls back to the default with a note.
4. **Delete.** Confirm, delete each file, `absent`. If it was the selected model, the editor falls back to the default. The default models are deletable too; they come back on next use.
5. **Start-up check.** For each model in the "last seen ready" list, check that its files are present; if not, mark `evicted` and show it once ("Your browser removed X to save space").

Local package differences: the same screens; `ModelStore` talks to the local server's API instead of the Cache API; downloads survive closing the tab and resume (HTTP range requests on the server side); `python` models are offered, and the first one prompts to set up the Python runtime (size shown).

The one interface the UI uses, with two implementations (browser and local):

```ts
export interface ModelStore {
  state(id: string): Promise<ModelState>; // computed from storage, never cached blindly
  download(id: string, onProgress: (p: { loaded: number; total: number; file: string }) => void, signal?: AbortSignal): Promise<void>;
  remove(id: string): Promise<void>;
  usedBytes(): Promise<number>; // sum over ready models, from the catalogue
}
```

## 8. Local package (phase 2)

A new folder `local/` (Node, TypeScript strict), published to npm as `depth-atlas` (the name was free on 2026-11-30). It contains the app built with `VITE_LOCAL=1`, which uses the local `ModelStore` (`app/src/models/local-store.ts`: reads model files from the server's `/models/` and drives its download API; **M5**, replaces the transformers.js `env.remoteHost` setting) and narrows the CSP `connect-src` to `'self'` (the browser never contacts Hugging Face; the server does, from the catalogue only).

`depth-atlas serve [--port 5390] [--open]`

- Serves `dist/`, the model files from disk, and a small API: `GET /api/models`, `POST /api/models/:id/download` (progress as server-sent events), `DELETE /api/models/:id`.
- Model files in one folder per model and revision: `~/.depth-atlas/models/<id>/<revision>/<path>` (overridable with `DEPTH_ATLAS_HOME`). Downloaded to `*.part`, sha256 checked, then renamed; interrupted downloads resume with HTTP range requests.

Security (the rules, each small):

- Listen on `127.0.0.1` only (never `0.0.0.0`); refuse to start otherwise.
- Check the `Host` header is `127.0.0.1:<port>` or `localhost:<port>` on every request. This blocks DNS rebinding, where a web page makes its own domain resolve to 127.0.0.1.
- No CORS headers at all, so other sites cannot read responses. For API calls that change state, require `Origin` equal to the server's own origin and a random per-run token that the server injects into the page it serves.
- Downloads only of files named in the catalogue, from `https://huggingface.co` at the pinned revision, checked against the catalogue's sha256. The API takes model ids, never URLs or paths.
- Never take a file path from a request. Files are served from `dist/` and the models folder only, with the resolved path checked to stay inside them (as the fixtures middleware in `app/vite.config.ts` already does).
- Python helper (phase 3): listens on another random `127.0.0.1` port, accepts only the Node server (token passed in an environment variable), loads only `safetensors` weights (no pickle), never `trust_remote_code`.

## 9. CLI (phase 2)

The owner: "We could also ship locally both a UI and a CLI. CLI is more for people who want to direct the work through a AI model like claude/codex."

### Smallest useful command set

```text
depth-atlas looks [--json]                         # looks, families, params (kind, range, step, options, default, main), presets, fields
depth-atlas models list [--json]                   # catalogue + state on this machine
depth-atlas models pull <id>
depth-atlas models rm <id>
depth-atlas render <image> -o <out.png>
    [--look moire] [--preset sunset] [--set key=value ...] [--params-json '{...}'] [--subject person|scene|object]
    | [--recipe <recipe.json | link | code>]
    [--crop x,y,size] [--size 1024|512|460] [--json]
depth-atlas serve [--port 5390] [--open]           # the UI
```

**M5** (owner answers and the engine spec): `effects` is now `looks` and `--effect` is `--look` (the app's term; v0 effect ids are look ids). `--subject` replaces `--depth-model` and `--mask-model`: phase 1 has one model per task, and the subject mode picks the mask model. A look or mode whose model is not installed exits 3 and names `models pull <id>`; `render` never downloads (an agent sees every download it causes). `render --json` prints:

```json
{ "schemaVersion": 1, "png": "/abs/path/out.png",
  "recipe": { "v": 1, "subject": "person", "a": { "look": "moire", "preset": "sunset", "params": { "...": "every param, resolved" } } },
  "subjectFound": true, "size": 1024, "crop": [0, 0, 1024], "image": [1024, 1365], "models": ["da-v2-small", "modnet"], "backend": "webgpu", "ms": 4120 }
```

**M8** (ui.md D5): `--recipe` renders anything the app's recipe panel shows, compose included: a path to a recipe JSON file, an app link, or the panel's code, parsed by `core/recipe.ts` ([engine.md](engine.md) 6.5), the same codec the app uses. It replaces `--look`, `--preset`, `--set`, `--params-json` and `--subject`; combining them exits 2. Those flags build a one-layer recipe, so `render` has one path. `--json` prints that recipe with every param resolved, which `--recipe` and the app's Paste both accept: an agent can repeat or hand back exactly what it rendered.

Depth and mask files stay in "Later" (owner: PNG path and resolved params are enough for now).

`render` with no crop uses the app's default (top-centred square). `--preset` and `--set` combine like the app: defaults, then preset, then overrides (`resolveParams` in `app/src/core/params.ts`).

### How it shares code, and why a headless browser renders

- `looks`, argument checking and `--help` text need no browser: the CLI imports `app/src/effects/meta.ts` (the `LOOKS` index) and `app/src/core/params.ts` (`checkParams`, **M5**). **M5**: both are TypeScript using the app's `@/` path alias, so Node cannot import them as they are; the CLI bundle (esbuild, built when the package is built) inlines them. Both are pure TypeScript with no DOM (checked: `meta.ts` imports only types; `params.ts` imports `color.ts` and types). New effects and params appear in the CLI with no CLI change.
- `render` starts the local server on a random port, launches headless Chrome through `playwright-core`, opens a page route `?cli=1` (like the existing `?parity=1`) that exposes one function: image bytes, crop, look, params, subject, size in, PNG bytes out, using the real engine (**M5**: `CreateEngine`, [engine.md](engine.md) section 5). Output is then the same image the web app exports, by construction.

| Way to render from Node | Same output as the web app? | Verdict |
|---|---|---|
| Headless Chrome running the built app | yes: same code, same shaders, same models. Already proven: `tests/real/live.mjs` runs the live site end to end in headless Chrome with WebGPU on this Mac; CI parity tests run the shaders in headless Chromium (SwiftShader) against the Python goldens | **use** |
| `headless-gl` (`gl` on npm) | no: WebGL 1 only; the renderer needs WebGL2 and float32 textures | no |
| Dawn in Node (`webgpu` on npm) | only after porting every shader from GLSL to WGSL: a second renderer to keep in sync | no |
| `onnxruntime-node` for models + any of the above for rendering | models yes (faster start), rendering still needs one of the above | later, maybe, for speed |
| The Python reference (`explore/appref/`) | close (matches goldens within tolerance), not identical; a second implementation and a PyTorch install | no |

Browser for the CLI: installed Chrome or Edge first (`channel: 'chrome'`, which gets the GPU: Metal on a Mac). If neither is found, exit with code 6 and print the one command that installs Playwright's headless shell (206 MB); never download a browser without being asked. On a Linux server with no GPU, it runs on SwiftShader and WASM: slower (warm signals about 4 s), same image.

### Agent friendly

- `--json` on every command: stdout holds exactly one JSON document with a `schemaVersion`; progress and logs go to stderr (JSON lines with `--json`). Without `--json`, short human text.
- Stable exit codes, documented in `--help`: 0 ok, 2 bad arguments (unknown look, preset or param, value out of range: the message names the allowed range and the closest valid value), 3 model not installed, 4 download failed, 5 image not readable, 6 no browser found, 7 out of memory, 1 anything else.
- Strict parameters: the app clamps and drops silently (right for a URL), the CLI refuses with exit 2 instead, so an agent learns the real bounds. `render --json` echoes the resolved params it used.
- No prompts, ever. Anything that would need consent is a flag; without it, exit 2 with the reason. (**M5**: no model needs one, since non-commercial models are not offered; an `--accept-licence <spdx>` flag on `models pull` comes back only if phase 3 adds one.)
- `--help` per command is generated from `meta.ts` (each param with label, range, step, unit, options and default) so it is always current. A short "Using it from an agent" section in the README with three example calls.

### Packaging

`npx depth-atlas@<version> <command>`, or `npm i -g depth-atlas`. Needs Node 22 or later and a Chromium browser. Published from GitHub Actions with npm provenance. A single binary (Node SEA or Bun) gains little while a browser is needed anyway: later, if asked. `uv` only runs the phase 3 Python helper.

### Later, not in the first CLI

- A warm session (`serve` keeps one browser, signals cached per image hash) so an agent's tenth tweak of a slider costs milliseconds instead of a fresh 2 to 5 s run.
- `render --preset a,b,c` or `--all-presets` writing one PNG each from one signals run, plus a contact sheet.
- `signals <image> --out dir/` to export depth and mask.
- An MCP server wrapping the same commands, if agents need more than a shell.

## 10. Phased plan

| Phase | Ships | Depends on | Size |
|---|---|---|---|
| 1 | `catalogue.ts` (default models + the spike's `web-optional` picks), `ModelStore` on the Cache API, the library screen (UX session), model choice per task in the signals worker (repo, revision, dtype read from the catalogue instead of `MODELS`), example renders made by a `tools/` script, `licences.txt` from the catalogue. Tests: store unit tests with a fake cache, e2e with Hugging Face stubbed (pattern of `tests/prod/`) | M4 model spike; UX session | about a week |
| 2 | `local/`: `serve` (local build, disk store, API, security rules), CLI `looks`, `models`, `render`; npm publish; CI smoke test on Linux (SwiftShader + WASM, Hugging Face stubbed) | phase 1 (catalogue, store interface) | about a week |
| 3 | Python helper (one PEP 723 script run by `uv run`, so `uv` installs pinned PyTorch on first use), `python` runtime entries, opt-in licence flow for non-commercial models | the spike recommending at least one local-only model whose renders justify it | a few days per model |
| later | warm CLI session, batch presets, MCP, Docker image only if someone needs a headless Linux server with an NVIDIA GPU | demand | |

## 11. Owner answers (2026-11-30)

| Question | Answer | Where it lands |
|---|---|---|
| Node for the local version | Node 22+ and Chrome or Edge: accepted | section 8, `engines` in `local/package.json` |
| Non-commercial models | not offered (no NC models anywhere) | catalogue has no `commercialUse` flag yet; adding one later is additive |
| Optional bigger models on the hosted site | yes: Object (BiRefNet_lite) and DINOv2-small as `web-optional` | [engine.md](engine.md) section 7.3 |
| Package name | `depth-atlas` on npm | section 9, Packaging |
| Where model files live | `~/.depth-atlas/models` (`DEPTH_ATLAS_HOME` overrides) | section 8 |
| Platforms | Mac tested; Windows and Linux "should work, untested", Linux CI smoke test | section 9; [engine.md](engine.md) section 11, unit P2 |
| What `render --json` returns | the PNG path and the resolved params | section 9 |

## 12. Acceptance (phase 2, units P1 and P2)

All boxes met on 2026-12-02 (P1: PR #20; P2: PR #27; tests in `local/test/` and `app/tests/cli/`; the by-hand renders and the publish dry run are recorded in `docs/ORCHESTRATION.md`). `image` in the `--json` output (decoded width and height) was added by P2, since `--crop` is in decoded pixels.

P1: server, store, CLI basics ([engine.md](engine.md) section 11).

- [x] `npx depth-atlas --help` and every command's `--help` list the looks, params (range, step, unit, options, default) and presets from `LOOKS`, with no hand-written look text.
- [x] `looks --json` prints one JSON document (`schemaVersion` 1) with every look, family, param and preset; a test compares it with `LOOKS`.
- [x] `models list --json` shows each catalogue model with size, licence, tier and its state on disk; `models pull <id>` downloads to `~/.depth-atlas/models/<id>/<revision>/<path>` via `.part`, checks sha256, resumes after a kill (range request, tested with a stub server that drops the connection); `models rm <id>` deletes the folder; `DEPTH_ATLAS_HOME` moves everything.
- [x] `serve` starts on `127.0.0.1` only and serves the `VITE_LOCAL` build; the app shows the local store's states and downloads through the server API.
- [x] Security tests (each a unit or HTTP test): a wrong `Host` header gets 403; no response carries CORS headers; a state-changing call without the right `Origin` or token gets 403; a request naming a path or URL instead of a model id gets 400; a path that resolves outside `dist/` or the models folder gets 404; downloads go only to the catalogue's Hugging Face URLs (stubbed fetch records them).
- [x] Exit codes 0, 2, 3, 4, 5 and 1 each have a test; `--json` keeps stdout to one document and logs to stderr.

P2: render and publish.

- [x] `render photo.jpg -o out.png --look moire --preset sunset --json` on the owner's Mac with Chrome and real models (by hand): the PNG matches an export of the same photo, crop and params from the web app (identical, or within the parity thresholds if headless Chrome picks a different GPU path), and the JSON has the fields of section 9.
- [x] `--recipe` with a compose code from the app renders the same image as the app's export (by hand, as above); a recipe with a bad value exits 2 naming it; `--recipe` with `--look` exits 2.
- [x] `--set` and `--params-json` out of range or off the step grid exit 2 with the allowed range and the nearest valid value (from `checkParams`); a look or mode whose model is missing exits 3 and names `models pull <id>`; no Chrome or Edge exits 6 with the install hint.
- [x] CI smoke on Linux (no GPU, no models; `tests/cli/`): the CLI drives `?cli=1&fixture=a` through `serve`, renders three looks from the fixture signals (`engine/fixture-signals.ts`) on SwiftShader, checks the PNGs are 1024 x 1024 and differ from each other, and checks the `--json` output against its schema.
- [x] The publish workflow runs `npm publish --dry-run` with provenance on a tag; the package contains only `dist/`, the CLI bundle, `README`, `LICENSE` and the licence notices.
- [x] README "Using it from an agent": three example calls with their JSON output.
