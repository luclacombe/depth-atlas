# render/ and effects/: RawSignals in, pixels out

Spec: [docs/spec/effects.md](../../../docs/spec/effects.md). Reference: `explore/appref/` (Python, tested against the original lab code). This file is the map of the code and the recipe for adding an effect.

## Pipeline

```mermaid
flowchart LR
  RS[RawSignals<br/>image, depth, mask] -->|copy| W[derive.worker.ts<br/>derive + packTextures]
  W -->|T0 depth eq m15 m08<br/>T1 detail eqBg detBg lumBg<br/>T2 nx ny nz mask| TX[3 x RGBA32F textures<br/>1024 x 1024, texelFetch only]
  P[effect + params] --> PR[effects/programs.ts<br/>shaderInputs: variant + uniforms]
  PR --> FS[fragment shader<br/>common.glsl + effect.frag.glsl]
  TX --> FS
  FS -->|full-screen triangle| OFF[off-screen RGBA8 1024<br/>+ mipmaps]
  OFF -->|trilinear blit| CV[preview canvas]
  OFF -->|readPixels, flip to y-down| EX[toBitmap / exportPNG]
```

- **Once per photo** (`setSignals`): `derive.ts` runs in a worker (sorts, blurs, percentiles; about 0.9 s at 1024 on an M3), then three `RGBA32F` textures are uploaded (about 10 ms). They stay cached on the CPU too, so a lost WebGL context can be rebuilt without deriving again.
- **Per slider change** (`render`): one draw of one fragment shader at 1024 x 1024 into an `RGBA8` texture, `generateMipmap`, one trilinear draw into the canvas. About 1 ms on an Apple M3 for every preset (table below). Programs are compiled on first use per (effect, style) and cached.
- **Export** reads the same 1024 texture back (`readPixels`, rows flipped to image order). The preview, the avatar rail and the PNG are all downscales of that one image, so they never disagree.

| File | What it does |
|---|---|
| `render/derive.ts` | The derived fields (effects.md §1), pure functions, unit tested against Python vectors (`testdata/derive`) |
| `render/derive.worker.ts` | Runs `derive` + `packTextures` off the main thread |
| `render/renderer.ts` | The `Renderer` contract: WebGL2 context, textures, program cache, off-screen target, export, context loss |
| `render/shaders/` | Full-screen triangle and the blit to the canvas |
| `effects/meta.ts` | `EFFECTS`: params, presets and `when` for the UI (pure data) |
| `effects/programs.ts` | Params -> (program variant, uniforms) per effect |
| `effects/shaders/common.glsl` | Pixel coordinates, texel reads, sub-sample interpolation, `comp`, `ramp3`, `finish`, `shade`, grating tests, `lines`, scene lines |
| `effects/shaders/*.frag.glsl` | One file per effect; styles are `#if` branches (`STYLE_*`, `INK_*`) |

## Rules the shaders follow (and why)

- **y-down pixels.** `pixelIJ()` gives `i = floor(x)`, `j = N - 1 - floor(y)`, like numpy. Textures are uploaded unflipped, so texel row 0 is the image's top row. The off-screen target is therefore upside down in GL terms; the blit and `readPixels` account for it.
- **Fields are read with `texelFetch` only** (filtering float32 needs an extension; we never use `LINEAR` on them).
- **Sub-samples** (moiré, bands): `X = i + s, Y = j + s`, `s in {0, 1/2}`. The lab upsampled fields with `cv2.resize`, which reads sub-sample `X` at texel coordinate `X - 0.25`. For one pixel that only ever touches the 3 x 3 texels around it, with weights 0.25 / 0.75, so the shader evaluates the *composed* quantity (moiré phase `F`, bands field `V`) at those 9 texels and `subsamples()` interpolates it. Interpolating `F` rather than its inputs matters: `m15 * eq` is not linear.
- **One sample per pixel** for topo, scene lines and depth. Line slope comes from the neighbouring texels exactly like `np.gradient` (central inside, one-sided at the border), never `dFdx`.
- **Exact tests where the lab's maths sits on a boundary.** Gratings test `0 < fract(x) < 0.5` instead of `sin(2 pi x) > 0`, and the carrier as a remainder (`halfOnPeriod`), because at lambda = 5 whole sub-rows sit exactly on a stripe edge. Grating cos / sin are snapped to the nearest multiple of 1/2 when they are within 2e-12 of it (0, ±30, ±60, ±90 degrees; `cosSin()` here, `cos_sin()` in Python), so the rgb grating at 60 degrees and an angle slider at 30 decide edge samples alike in both. Radial rings compare squares (`r^2` is exact) to find samples on a ring edge. `lines()` picks majors with `roundEven` and an integer modulo. The Python reference makes the same decisions, so the goldens test the port, not rounding luck.
- **`when` is enforced, not just shown.** `shaderParams()` replaces every param that does not apply under the current params with its default before uniforms are built, so a hidden slider (or a hand-edited URL) can never change the picture. `programs.test.ts` checks this for every preset, and that changing any param that applies changes the uniforms. `when` is a list of conditions that must all hold (moiré `ink2`: style is classic or radial *and* ink is ramp), read on the effective params, so a hidden controller counts as its default (`core/params.ts` `effectiveParams`; controllers are declared first).

## Adding an effect (or a style)

1. **Reference first.** Add the look to `explore/appref/render.py` (a style function for an existing effect, or a new effect in `EFFECTS` with defaults and presets), with a port-regression test against the lab code in `explore/tests/test_render.py` (bit-exact, or within 1/255 with a reason).
2. **Golden.** Add one line per new shader path to `GOLDENS_FULL` in `tools/export_fixtures.py` and re-render: `uv run --project explore python tools/export_fixtures.py --goldens a` (and `--goldens b --small` if it is one of the main three). Existing goldens must come out byte-identical; commit the new PNG and `index.json`.
3. **Metadata.** Add params, presets, `when` and `unit` to `effects/meta.ts` (`Param.default` is the default look; `presets[0]` has `params: {}`; defaults and preset values sit on the `step` grid), and the spec table in `docs/spec/effects.md`.
4. **Shader.** New `effects/shaders/<effect>.frag.glsl` (or a new `#if STYLE_<NAME>` branch). Use the `common.glsl` helpers; declare one uniform per param it reads.
5. **Program.** Add an `EffectProgram` to `effects/programs.ts`: `variant()` returns the cache key and the one-hot defines, `uniforms()` maps params to uniforms by id. `programs.test.ts` fails if a declared uniform is not set (or the reverse), if a hidden param leaks into the uniforms, or if an active param is not wired.
6. **Parity.** `src/effects/goldens.test.ts` fails until fixture `a` has a golden for every program variant and every select / boolean value the shader sees (so step 2 cannot be skipped); add the preset to `ALL_PRESETS` in `tests/parity/page.ts` if it is new. Run the parity tests and look at the contact sheet (below).

## Tests and measurements

| What | How |
|---|---|
| Units: derive, metadata, shader inputs, golden coverage | `npm test` |
| Parity vs the Python goldens (SwiftShader, CI) | `npx playwright test tests/parity --project dev` |
| `render()` timing + derive budget (real GPU, installed Chrome, not CI) | `npx playwright test -c tests/parity/gpu.config.ts` |
| The same plus parity, presets and context loss on the real GPU | `GPU_ALL=1 npx playwright test -c tests/parity/gpu.config.ts` |
| All 16 presets as PNGs (for a contact sheet) | `CONTACT_DIR=/some/dir npx playwright test tests/parity/presets.spec.ts --project dev` |
| Context loss | `tests/parity/context-loss.spec.ts` (in the parity run) |

Goldens: 14 on fixture `a` (the 11 shader paths, plus moiré solid ink, the grating at 30 degrees and depth invert, which no other golden exercises), 3 on `b`.

Parity results (M2, blurred, per channel, in 8-bit levels): MAE at most 0.003 on every golden except the 30-degree grating (0.013), p99 at most 0.1 (0.29 at 30 degrees); the unblurred 512 renders differ by more than 8 levels at 0 to 44 of 262,144 pixels (moiré sub-samples that sit on a threshold). Same on SwiftShader (CI) and on Apple M3 / Metal. The limits are MAE 0.25, p99 2 and 200 pixels over 8 levels, not the spec's starting 3 and 20: one wrong constant (moiré `kd` 0.12 to 0.10, bands `form`, topo `width`) moves MAE by only 0.5 to 1 and would pass at 3.

`render()` on an Apple M3 (Chrome, ANGLE Metal; `performance.now()` around `render()` plus a 1-pixel `readPixels`, 40 runs after warm-up, timer resolution 0.1 ms):

| Effect | median | p95 |
|---|---|---|
| depth (3 presets) | 0.8-1.1 ms | 1.0-1.2 ms |
| moiré (7 presets) | 0.9-1.6 ms | 1.0-1.9 ms |
| bands (4 presets) | 1.1-1.8 ms | 1.2-3.2 ms |
| topo (2 presets) | 1.0-1.3 ms | 1.1-1.6 ms |

Ranges cover two runs, the slower one with other builds running on the machine.

The first render of a program also compiles it: 4-12 ms with Chrome's shader cache warm, up to about 135 ms cold (the first program on the page).

## Context loss

On `webglcontextlost` the renderer drops every GL object and keeps the derived fields and the last `(effect, params)`. While lost, `render()` records the look and returns, and `toBitmap` / `exportPNG` reject (they never return an older look). Chromium delivers the event a moment after the loss, so `readPixels` also checks `gl.isContextLost()`: an export in that gap rejects instead of returning a blank PNG. A failed rebuild on restore is logged, not thrown from the event handler. On `webglcontextrestored` it recreates the target, the blit program and the textures, re-uploads the cached fields and redraws the last look; programs recompile on demand.
