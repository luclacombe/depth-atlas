# Foundation (M1 walking skeleton)

Repo, tooling, CI/deploy, the `core/` contracts, fixtures and the test harness. Built in the main session as part of the walking skeleton: one thin path from upload to exported moiré, deployed, before any parallel work. Overview and contracts: [README.md](README.md).

## 1. Repo layout

The repo is the existing `depth-atlas` folder. The app lives in `app/` so the Python lab stays alongside it as the reference implementation.

```
depth-atlas/
  app/                      Vite + React app (everything shipped)
    src/
      core/                 contracts + small shared utils (main session only)
      signals/              photo -> RawSignals (main session)
      effects/  render/     derive, renderer, shaders, EFFECTS metadata (effects session)
      ui/                   screens and controls (UI session)
      main.tsx  App.tsx     composition root + dev routes (main session)
    fixtures/<name>/        RawSignals on disk + goldens (see below)
    public/examples/        start-screen example renders (*.webp, from fixtures)
    tests/e2e/  tests/parity/
    index.html  vite.config.ts  playwright.config.ts  ...
  explore/                  Python lab (reference implementations, uv project)
  tools/export_fixtures.py  Python: public-domain photo -> fixtures + goldens (runs in explore's uv env)
  docs/spec/                this spec
  research/                 research notes + shortlist
  .github/workflows/        ci.yml, deploy.yml
```

## 2. Tooling

| Area | Choice | Notes |
|---|---|---|
| Runtime | Node, current LTS, pinned in `.nvmrc` | M1: `.nvmrc` = 24. TypeScript 6.0.3 (typescript-eslint 8.74 supports < 6.1; TS 6 also drops `baseUrl`, so `paths` stand alone). jsdom 29 (jsdom 30+ needs Node 24.15). |
| Package manager | npm (lockfile committed) | fewest moving parts |
| Build | Vite, React, TypeScript | `strict: true`. Not `exactOptionalPropertyTypes` (fights shadcn/Radix props) or `noUncheckedIndexedAccess` (turns every typed-array read in the blur loops into `number \| undefined`). |
| Styling | Tailwind CSS + shadcn/ui | components copied into `src/ui/components/ui/` |
| Lint/format | ESLint (flat config, typescript-eslint, react-hooks) + Prettier | `npm run lint` fails CI on warnings |
| Unit tests | Vitest | node env for maths, jsdom for components |
| Browser tests | Playwright, Chromium only | WebGL2 runs headless via SwiftShader; Chrome 137+ may need `--enable-unsafe-swiftshader` (set in `playwright.config.ts`). `webServer` runs `vite --mode test` so fixtures are served. Safari and Firefox: checked by hand before release. |
| Shaders | GLSL ES 3.00 in `.glsl` files, imported with `?raw` | no shader build step |
| Workers | Vite module workers (`new Worker(new URL(...), { type: 'module' })`) | tiny typed message protocol, no Comlink |
| Crop | `react-easy-crop` | pan, zoom, touch and keyboard already handled |
| Python | the existing `explore/` uv env | fixtures + goldens only; CI never runs Python |

Scripts: `dev`, `build`, `preview`, `typecheck`, `lint`, `test` (vitest), `test:e2e` (Playwright, includes parity), `check` (typecheck + lint + test + build + test:e2e).

Versions: pin the exact version of `@huggingface/transformers` (its API moves) and the model `revision` hashes; other deps by lockfile.

Bundle: `@huggingface/transformers` is imported dynamically after the user picks a photo, so the start screen loads fast. Only ORT's `asyncify` wasm + `.mjs` are shipped, imported with Vite `?url` so they land in `dist/` (never committed). Exact pins are in [signals.md](signals.md#2-runtime-details).

## 3. CI and deploy

- `ci.yml` on PRs and pushes: `npm ci`, then `npm run check` (Playwright: WebGL2 smoke test, e2e, parity). Cache npm and Playwright browsers.
- `deploy.yml` on push to `main`: build with `base: '/<repo>/'` and publish `app/dist` to GitHub Pages via the official Pages actions. M1: it runs when `ci.yml` finishes green for a push to `main` (`workflow_run`, building the commit CI tested), plus by hand (`workflow_dispatch`), so a red commit is never deployed.
- Fixtures are served in dev and test mode only; they are excluded from the production build. The start-screen examples are separate small files in `public/examples/`.
- No secrets. No model downloads in CI (no GPU on the runners; slow and flaky).
- M3: the build writes `licences.txt` next to `index.html`: the model licences, then every npm package whose code is in the build (main bundle, both workers, and `tailwindcss` / `tw-animate-css`, which Tailwind compiles into the CSS) with its licence text. A small Vite plugin in `vite.config.ts` collects the packages from each bundle's module ids and emits the file into whatever `outDir` the build uses (about 50 packages, 80 KB). MIT packages that ship no licence file (onnxruntime-web, onnxruntime-common, react-remove-scroll-bar) get the MIT text with the holder from their repository; onnxruntime-web also gets a link to ONNX Runtime's `ThirdPartyNotices.txt` at the bundled commit (its wasm links third-party code). `rollup-plugin-license` was tried first: it pulls in Rollup 4, lodash and moment as peers of a Rolldown build and writes to a fixed path, not Vite's `outDir`. The start screen links to the file in a small footer (also the source code and the model licences); the link is only shown in builds (the file exists only there). The `prod` Playwright project checks the link and the file.

## 4. Contracts

Extract `app/src/core/` from the working skeleton, matching the types in [README.md section 3](README.md#3-contracts-the-only-shared-code), plus:

- `core/fixtures.ts`: `loadFixture(name): Promise<RawSignals>` (dev/test only).
- `core/color.ts`: `hex(s) -> [r,g,b]` in 0..1, and the GitHub dark palette constants used across effects and UI:
  `canvas #0d1117, subtle #161b22, border #30363d, fg #e6edf3, muted #7d8590, blue #58a6ff, purple #bc8cff, pink #f778ba, green #3fb950, orange #f0883e`.
- `core/params.ts`: `resolveParams(info, presetId?, overrides?)` (defaults <- preset <- overrides), `encodeParams/decodeParams` for the URL hash (`#e=moire&p=<base64url JSON>`), with validation against the `Param` list (unknown keys dropped, numbers clamped; M3: and snapped to their `step`).

Unit tests for `params.ts` (round trip, clamping, unknown keys) and `color.ts`.

## 5. Fixtures

Fixtures are `RawSignals` saved to disk, made by the Python lab from public-domain portraits, so effects and UI work can run and be tested without the models.

After v0 (2026-11-30, [engine.md](engine.md) section 11, unit U3a): fixtures `a`, `b` and a new fixture `c` (the CC0 cat from `tools/scenes/`) gain `edges.u8` (TEED, stretched, x255) and `features.f16` (DINOv2, 37 x 37 x 384 float16, row-major); `c` also has `mask-object.u8` (BiRefNet_lite). `core/fixtures.ts` gains `loadFixtureOutputs(name)` for them; new looks list their goldens per family in `golden/index-<family>.json`, with an optional `subject`.

```
app/fixtures/<name>/
  image.png        1024x1024 RGB, the crop
  depth.u16        raw little-endian uint16, 1024*1024, depth * 65535
  mask.u8          raw uint8, 1024*1024, mask * 255
  (M5) edges.u8, features.f16, mask-object.u8: the other task outputs (app/fixtures/README.md)
  meta.json        { source_url, licence, author, crop, models: { <task>: <pinned model> } }
  golden/<effect>__<style>.png   Python reference render at 1024, area-downsampled to 512
  golden/index.json              M1: [{ file, effect, preset, overrides, size }] per golden
```

M1: `image.png` is written without colour chunks (sRGB values as is) and decoded with `colorSpaceConversion: 'none'`. `loadFixture()` sets `meta.backend = 'wasm'` (the contract has no third value; the fixtures came from onnxruntime CPU, as `meta.json` says).

`depth.u16` and `mask.u8` come from the same models the app uses, so they double as the reference on the `?dev=signals` page.

Why raw binaries: browsers decode PNGs through canvas at 8 bits and may colour-manage them; raw arrays are exact and trivial to read.

`tools/export_fixtures.py <photo> <name>`:
1. Crop with the lab rule (YuNet face box x 2.4, nudged down 0.15 x face height), resize to 1024. Python only; the app lets the user crop.
2. Depth: **DA-V2 Small** fp32 ONNX at 518 via `explore/appref/signals_onnx.py` (same file and pinned revision as the browser), percentile normalisation p1..p99.5.
3. Mask: **MODNet** fp32 ONNX via the same module.
4. Writes the files above (quantised with `np.round`, never a floor cast), then renders one golden per shader path (list in [effects.md](effects.md#parity)) with the Python reference code ported to the browser recipe (depth-derived detail, bilinear field upsampling). Goldens are rendered from the **quantised** fields, exactly what the browser reads.
5. Writes `app/public/examples/<name>__<preset>.webp` (512 px) for the start screen.

Two fixtures: `a` (plain background) and `b` (busy outdoor background, ideally glasses or a cap). About 14 goldens at 512 px in total: no Git LFS needed. Sources and licences in `app/fixtures/SOURCES.md`.

## 6. Privacy and git hygiene (hard rules)

- `git init` happens in M1. Before the first commit, `.gitignore` must cover: `explore/signals*/`, `explore/out/`, `explore/models/`, `finalists/`, `.env`, `*.onnx`, `node_modules/`, `app/dist/`, `.DS_Store`, Playwright reports.
- Never commit the author's photos, crops, signals or outputs (including `finalists/`). Only public-domain fixtures go into git.
- The app never uploads the image. No analytics in v0. The privacy text says so, and also that model files download from Hugging Face (which sees the visitor's IP, like any CDN).
- **CSP** (meta tag, injected by a Vite plugin at build time only, because it breaks dev HMR):
  `default-src 'self'; script-src 'self' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; connect-src 'self' https://huggingface.co https://*.hf.co; img-src 'self' blob: data:; style-src 'self' 'unsafe-inline'`.
  Model weights come from `huggingface.co`, which redirects to a region-specific CDN host (`us.aws.cdn.hf.co` in the spike; keep the `*.hf.co` wildcard). `blob:` in `script-src` is needed: transformers.js re-hosts the ORT `.mjs` factory as a blob URL. transformers.js would load the ONNX Runtime wasm from jsdelivr by default, so `env.backends.onnx.wasm.wasmPaths` points at our own copy. The spike ran a production build with this CSP: zero violations. An e2e test fails on any request to another host (including from the signals worker): cheap, and it backs the privacy claim.
  M1: (1) A `<meta>` CSP does not reach a dedicated worker loaded from a URL: the worker's policy comes from its script's response headers, which GitHub Pages cannot set. Verified: with `connect-src 'self'` the signals worker still fetched from Hugging Face. So the signals worker replaces its own `fetch` with one that only allows the same hosts as `connect-src` (`signals/allowlist.ts`, installed before transformers.js loads; redirects are not re-checked). (2) The CSP also has `base-uri 'self'` (not covered by `default-src`). (3) CI runs the production build too (Playwright project `prod`, `tests/prod/`): Hugging Face stubbed with 404s, it checks the CSP meta, no request to another host, no CSP violation, the allowlist from inside the live worker, and that the failure is shown with a way back. The dev-server e2e on `?fixture=a` never reaches the model path.

## 7. Testing strategy

| Layer | Tool | What |
|---|---|---|
| Pure maths | Vitest | derive steps (equalisation, blur, high-pass, percentile), params, colour, depth preprocessing |
| Shaders vs lab | Playwright `tests/parity/` | one render per shader path from fixture signals, compared to `golden/` (tolerance in effects.md) |
| Signals vs lab | `?dev=signals` page, by hand | depth Pearson r and mask IoU vs the fixture files (not CI) |
| UI | Vitest + Testing Library | controls generated from `Param` (incl. `when`), preset apply, URL round trip |
| WebGL2 smoke | Playwright | a trivial shader renders a known colour in CI's headless Chromium (catches SwiftShader/flag problems early) |
| End to end | Playwright `tests/e2e/` | load app with `?fixture=a`, switch effects, move a slider, export PNG (size/format checked), no requests to non-allowed hosts |

## 8. M1 acceptance

- [ ] `git init`, `.gitignore` per section 6, first commit contains no personal images (checked with `git ls-files`).
- [ ] Deployed on Pages: upload a real photo, crop, compute depth + mask, see the moiré sunset, export a PNG. Production CSP, no console errors.
- [ ] `core/` contracts + `params.ts` + `color.ts` + `fixtures.ts`, with unit tests; `effects/meta.ts` with all 16 presets as data.
- [ ] `main.tsx` routes `?fixture=`, `?dev=signals` and `?parity=1`.
- [ ] 2 fixtures with goldens, `SOURCES.md`; parity test passing for moiré classic.
- [ ] CI green, including the WebGL2 smoke test.
- [ ] `docs/spec/*` updated with anything M1 changed.
