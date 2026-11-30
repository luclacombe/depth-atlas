# Effects (RawSignals in, pixels out)

Owns `app/src/effects/`, `app/src/render/` and `tests/parity/`. Implements `Renderer` and owns `EFFECTS: EffectInfo[]` as pure data in `effects/meta.ts` (see [README.md](README.md#3-contracts-the-only-shared-code)). M1 builds the derive step, the renderer and moiré classic; the M2 effects session adds the rest.

After v0 (2026-11-30): the base texture `T3`, lazy field groups (`relief`, `tone`, `fourier`, `edges`, `dino`) and renderer additions are in [engine.md](engine.md) sections 4 and 6; the 25 new looks and the moiré `fringes` style, shared shader helpers and their parity rules in [looks.md](looks.md). This file stays the v0 reference: v0's four looks do not change.

The Python lab is the reference: every formula below comes from `explore/` (`round3.py`, `moire4.py`, `bands_variants.py`, `gh_bands.py`, `bands_muted.py`, `topo_variants.py`), with the browser recipe changes marked **[browser]**.

Notation:
- `N = 1024` (reference size). Image space is **y-down** (row 0 = top), like numpy. Textures are uploaded unflipped (`UNPACK_FLIP_Y_WEBGL = false`), so texel row 0 is the top row.
- `blur(a, s)` = Gaussian, sigma `s` px, kernel radius `int(4s + 0.5)`, reflect borders (scipy `gaussian_filter` defaults).
- `pct(a, q)` = numpy-style linear percentile.
- `comp(bg, ink, L, a=1) = mix(bg, ink, clamp(L, 0, 1) * a)` (the lab clips `L`).
- Colours are sRGB hex treated as plain 0..1 numbers (no linearisation, like the lab).

## 1. Derive step (CPU, worker, once per photo)

`render/derive.ts` (pure functions, unit tested) + `render/derive.worker.ts`. Input `RawSignals`; output float fields at `N x N`:

| Field | Formula | Used by |
|---|---|---|
| `lum` | `img · (0.299, 0.587, 0.114)` | lumBg |
| `m15`, `m08` | `blur(mask, 1.5)`, `blur(mask, 0.8)` | moiré dimming; bands/topo subject/background blend |
| `ds` | `(depth - pct(depth[M], 2)) / (pct(depth[M], 99.8) - pct(depth[M], 2))` clamped, `M = mask > 0.5` | eq, normals |
| `eq` | `clamp(0.7 * rank(ds; ds[M]) / |M| + 0.3 * ds)` where `rank` = searchsorted-left in sorted `ds[M]` | all effects |
| `detail` **[browser]** | Subject-only high-pass (M0: the plain `depth - blur(depth, 10)` is dominated by the silhouette step and does nothing): `w = mask > 0.5`; `h = w ? depth - blur(depth·w, 10) / blur(w, 10) : 0`; `h /= std(h[blur(mask, 6) > 0.99])`; `detail = clamp(blur(h, 1.5), -2.5, 2.5)`. Reference: `explore/appref/derive.py` `detail_masked`. (Lab used integrated Marigold normals.) M1: appref's `derive()` now uses this by default (it used the plain high-pass), and in the subject fallback it sets `mask = 1` for `m15`, `m08` and `detail` as §1 says; the depth presets in appref follow §4.1 (defaults subject + sunset). Goldens are made from the aligned appref. M1: if the interior (`blur(mask, 6) > 0.99`) has under 0.5% of the pixels, the std is taken over `w` instead (appref and `derive.ts`). | moiré |
| `normal` **[browser]** | from `blur(ds, 1.5)`: `n = normalize(-k*dx, -k*dy, 1)`, `k = 500`, central differences, one-sided at the borders (`np.gradient`), y-down (lab used Marigold normals) | bands form shading |
| `eqBg` | `rank(blur(depth,1.2); values at mask < 0.5) / count` (equalised over the background only, evaluated everywhere) | scene lines |
| `detBg` **[browser]** | `h = blur(depth - blur(depth, 8), 1.2)`; `detBg = clamp(h / std(h[bg]), -3, 3)` | scene lines |
| `lumBg` | `l = blur(lum, 2.5)`; `clamp((l - pct(l[bg],1)) / (pct(l[bg],99) - pct(l[bg],1)))` | scene lines |

Fallbacks: if `|M|` is under 1% of pixels, treat the whole image as subject: use `mask = 1` for `ds`, `eq`, `detail`, `m15`, `m08` and the depth effect's subject style (no person found: the effect still works on the whole scene). If the background (mask < 0.5) is under 1% of pixels, set `eqBg = detBg = 0`, `lumBg = 0.5`. Any division whose divisor has `|d| < 1e-6` returns 0 (a float32 blur of a flat region leaves std ~1e-8; dividing by it would turn rounding noise into ±1). `std` is the population std (ddof 0). The lab divided by `range + 1e-8`; that moves a handful of moiré sub-samples sitting exactly on a threshold, which the goldens (spec rule) already account for.

Budget: < 1.5 s for all fields at 1024 in a worker on a mid laptop.

**Textures**: `RGBA32F`, read with `texelFetch` (core WebGL2; only *filtering* float32 textures needs an extension, so we never use `LINEAR` on them). Half floats are not precise enough: `eq` near 1 moves in steps of about 0.0005, which is 0.03 contour cycles at `n = 60` and visibly wobbles topo lines. Packing: `T0 = (depth, eq, m15, m08)`, `T1 = (detail, eqBg, detBg, lumBg)`, `T2 = (nx, ny, nz, mask)` (the depth effect's subject style needs the raw mask). About 48 MB of GPU memory.

## 2. Renderer

- One WebGL2 context per `Renderer`; full-screen triangle; one program per (effect, style), compiled lazily and cached.
- **Always render at 1024.** `render()` draws the effect into an off-screen `RGBA8` texture at `N x N`, generates mipmaps, and draws that texture into the preview canvas (trilinear downscale). `toBitmap(size)` (avatar rail) and `exportPNG(size)` read the same texture. So the preview, the rail and the export always show the same pattern, and shaders never scale coordinates. Export sizes below 1024 use `createImageBitmap(..., { resizeQuality: 'high' })`.
- **Pixel coordinates** (y-down, matching the lab): `i = floor(gl_FragCoord.x)`, `j = N - 1 - floor(gl_FragCoord.y)`. Sub-sample positions are `X = i + s.x`, `Y = j + s.y` with `s ∈ {0, ½}²`.
- **Reading fields at sub-samples** (moiré, bands): the lab upsamples fields with `cv2.resize`, which puts sub-sample `X` at texel coordinate `X - 0.25`. The shader does bilinear interpolation by hand at `(X - 0.25, Y - 0.25)` with four `texelFetch` reads, clamped at edges. Interpolate the **composed** quantity the lab upsamples: for moiré, compute the phase `F` at each of the four texels and interpolate `F` (not depth, eq, m15, detail separately: `m15 · eq` is not linear); for bands, interpolate `V`. The goldens use bilinear upsampling to match (the lab used bicubic; the difference is invisible, and bilinear is what a shader does naturally). M2: the four sub-samples of one pixel only ever touch the 3 x 3 texels around it, with weights 0.25 / 0.75, so the shader evaluates `F` (or `V`) once at those 9 texels and interpolates from them (`subsamples()` in `common.glsl`): the same numbers, 18 texel reads per moiré pixel instead of 32.
- **Supersampling per effect** (matches the lab exactly):
  - Moiré: pattern coverage `P` at the 2x2 sub-samples, averaged; then dimming, gain, clip and colour once per pixel.
  - Bands: band colour picked per sub-sample and averaged; form shading applied once per pixel.
  - Topo and scene lines: one sample per pixel at the texel (`texelFetch` at `(i, j)`), no supersampling. Line slope `w = |∂V/∂x| + |∂V/∂y| + 1e-4` from central differences of neighbouring texels (one-sided at the border), exactly `np.gradient`. No `dFdx`.
  - Depth: one sample per pixel.
- `render()` under 16 ms on an integrated GPU (M-series, recent Intel/AMD). M2: 1 to 2 ms for every preset on an Apple M3 (Chrome, ANGLE Metal), see `app/src/render/README.md`.
- Handle `webglcontextlost` / `restored` (re-create programs and textures from the cached derived fields). M2: while lost, `render()` records the look and returns, and `toBitmap` / `exportPNG` reject (never an older look), including in the moment between the loss and Chromium's delayed `webglcontextlost` event (`readPixels` checks `isContextLost()`); on restore the last look is redrawn.

## 3. Shared pieces

- `scene lines` (background line work), per pixel:
  `vd = eqBg * 40 + detBg * 0.15 + 0.5`, `vl = lumBg * 14 + 0.5`,
  `scene = clamp(lines(vd, 1.0, 5, 0.7, 0.9) + 0.6 * lines(vl, 0.9, 0, -, 0.9), 0, 1)`.
- `lines(v, width, majorEvery, minor, steep)`:
  `f = |v - round(v)|`; `L = clamp(1 - f / (w * width))`; `L *= clamp((steep - w) / (0.5 * steep))`; if `majorEvery > 0`: `L *= (round(v) mod majorEvery == 0) ? 1 : minor`. `round` is numpy's round-half-to-even: use GLSL `roundEven()` (plain `round()` is implementation-defined at .5 and decides which lines are majors).
- `finish(sub, back) = mix(back, sub, m08)`.
- `ramp3(t, c0, c1, c2, mid)`: piecewise linear, stops at 0, `mid`, 1.
- `shade(n) = clamp(dot(n, normalize(-0.5, -0.6, 0.65)))`.

## 4. Effects

Each effect = `EffectInfo` (params + presets) + one fragment shader (styles via `#define`). `Param.default` holds the default look; `presets[0]` is that look with `params: {}`; other presets list only what they change. Bracketed ranges are slider ranges. `when` says which styles a param applies to (the UI hides it otherwise).

M2: styles are one-hot defines (`#define STYLE_RADIAL 1`, the others 0; GLSL ES rejects undefined names in `#if`): moiré `STYLE_*`, topo `INK_TWO_TONE` / `INK_RAMP`, depth `STYLE_SCENE` / `STYLE_SUBJECT`; bands `k` and the depth palette are uniforms. `when` is also enforced by the renderer: a param that does not apply under the current params is replaced by its default before the uniforms are built (`effects/programs.ts` `shaderParams`), so a hidden slider or a hand-edited URL can never change the picture (unit tested for every preset, together with "changing any param that applies changes the uniforms"). ~~Limit: `when` names one controlling param, so moiré `ink1`, `ink2` and `inkMid` stay shown (and are sent, unused) with solid ink.~~ M3: `when` is a list of conditions that must all hold, read on the effective params (a hidden controller counts as its default; `core/params.ts` `effectiveParams`, which `shaderParams` now is). Moiré `ink1` is `style ∈ {classic, radial, woven} and inkMode = ramp`, `ink2` and `inkMid` are `style ∈ {classic, radial} and inkMode = ramp`; woven keeps `ink1` because its hidden `inkMode` reads as the default `ramp`. Checked for every effect: every other select-controlled gap was already covered. Params that a shader ignores only at certain numbers (topo `minor` when `majorEvery` is 0 or 1, `bgInk` when `bgAlpha = 0`, two-tone `minorWidth` / `minorInk` when `majorEvery <= 1` and `minorWidth <= width`) stay shown: `when` conditions are on select values only. Parity goldens unchanged (the reset uniforms were unused).

### 4.1 Depth

Params: `style` select {`scene`, `subject`}, `palette` select {`grey`, `sunset`}, `invert` boolean.
- `scene`: `t = depth`. `subject`: `t = eq * mask` (soft mask, as the lab's `raw_subject`).
- `grey`: `t` as grey. `sunset`: 5-stop ramp `#140c28 @0, #6e1e5a @.35, #e65a3c @.6, #fab45a @.85, #fff0d2 @1`.
- Presets (first is default): `sunset` (subject, sunset), `subject` (subject, grey), `raw` (scene, grey).

### 4.2 Moiré (default effect)

Phase field (cycles): `F = Kb * depth + m15 * (Ks * eq + kd * detail)`.

Params: `style` select {classic, radial, rgb, dots, woven}; `lambda` wavelength [3..10] = 5; `Ks` depth cycles [4..20] = 11; `kd` detail [0..0.4] = 0.12; `Kb` background cycles [0..12] = 6; `tilt` [0..0.05] = 0.015 (when classic, rgb, woven); `angle` deg [-90..90] = 0 (when classic); `bgDim` [0..1] = 0.35 (when classic, radial); `inkMode` {ramp, solid} (when classic, radial); `ink0`, `ink1`, `ink2` colours, `inkMid` [0.1..0.9] = 0.5 (when classic, radial; `ink0` also dots and woven, `ink1` also woven; M3: `ink1`, `ink2`, `inkMid` only with ramp ink); `bg` colour = `#0d1117`. M3: `lambda` has unit px, `angle` degrees (`Param.unit`).

Gratings: write `[sin(2πx) > 0]` as `[0 < fract(x) < 0.5]` in GLSL (identical in exact arithmetic; phase arguments reach ~1400 rad, and some GPUs reduce large `sin` arguments poorly). ~~The Python reference keeps `sin`.~~ M1: the Python reference uses the same exact test (`appref.render._half`, `0 < mod(x, 1) < 0.5`). float64 `sin` at exact multiples of π returns ±1e-16 with a pseudo-random sign; at λ = 5 every sub-row `Y = 2.5k` sits exactly on a carrier boundary, so `sin` decided 205 of 1024 pixel rows at random on fixture `a` (blurred MAE 6/255, fails parity by design). The lab's `sin` stays available as `grating="sin"` for the moire4 regression. In GLSL the carrier `u/λ` is tested as a remainder (`halfOnPeriod(u, λ)`: `r = u - λ·floor(u/λ)`, then `0 < r < λ/2`), because `fract(u/λ)` rounds `u/λ` first and misjudges exact boundaries the same way.

M2: grating cos / sin are exact where they are a multiple of ½ (snapped when within 2e-12): θ = 90° (woven's vertical grating, classic at ±90°) is `(cos, sin) = (0, 1)` and rgb's 60° / 120° gratings have `cos = ±0.5` exactly, in the shader (`cosSin()` in `programs.ts`) and in the reference (`appref.render.cos_sin`). Float64 `cos(π/2) = 6e-17` would put the `X = 0` column a hair inside a stripe, and `cos(π/3) = 0.5000000000000001` decided about 100 column-0 sub-samples of rgb differently from the GPU's exact 0.5. Radial tests the ring carrier as a remainder of `r` too, and treats sub-samples exactly on a ring boundary (`r = m·λ/2`: the centre row and column and Pythagorean points) as off, as exact arithmetic does: they are found by comparing `r²` (exact in float32) with `(m·λ/2)²`, because a GPU `sqrt` can land them an ulp inside (Metal did, at 137 pixels). The reference takes `r` in float64 (the lab's float32 `hypot` is kept for the regression). Dots has no `sin`, so the lab and the spec test are the same code.

Styles (`u = Y cosθ + X sinθ`, `v = X cosθ - Y sinθ`; "dim" = `bgDim + (1 - bgDim)·m15`; `ink = ramp3(eq, ink0..2, inkMid)` or solid `ink0`, evaluated once per pixel):
- **classic**: `P = [sin(2πu/λ) > 0] AND [sin(2π(u/λ + v/λ·tilt + F)) > 0]`; `out = comp(bg, ink, P · dim)`.
- **radial**: `r = |(X, Y) - (N/2, N/2)|`; `P = [sin(2πr/λ) > 0] AND [sin(2π(r/λ + F)) > 0]`; `out = comp(bg, ink, P · dim)`.
- **rgb**: three classic gratings at θ = 0°, 60°, 120°, each with `F_k = Kb·depth + m15·(Ks·eq + kd·detail)·s_k`, `s = (1, 1.2, 1.4)`, one per channel: `out = clamp(bg + 0.95 · (g0, g1, g2) · (0.3 + 0.7·m15))`.
- **dots** (λ default 7): `d1 = |fract((X, Y)/λ) - 0.5|² < 0.05`; rotate by 3° to `(Xr, Yr)`, `d2 = |fract((Xr, Yr)/λ + 0.5F) - 0.5|² < 0.05`; `P = d1 OR d2`; `out = comp(bg, ink0, clamp(1.3P) · (0.3 + 0.7·m15))`.
- **woven** (λ default 6): `h` = classic coverage at θ = 0 with `F`; `vv` = classic coverage at θ = 90° with `0.8F`; `out = comp(comp(bg, ink1, 0.85·vv), ink0, 0.9·h) · (0.35 + 0.65·m15)`.

Presets (the lab's `moire4.py` looks; first is default):

| id | style | inks (mode) | other |
|---|---|---|---|
| `sunset` | classic | ramp `#c2366e`, `#ff8a3d`, `#ffe6c2`, mid 0.5 | |
| `mono` | classic | solid `#e6edf3` | |
| `accent` | classic | ramp `#58a6ff`, `#bc8cff`, `#f778ba`, mid 0.55 | |
| `radial` | radial | ramp `#f6d77a`, `#fbe6ae`, `#fff5e1`, mid 0.5 (= the lab's 2-stop ramp; M2: the M1 table had `#fbeec2`, which is not its midpoint; `#fbe6ae` is the midpoint (250.5, 230, 173.5) rounded, within 0.5/255 of the lab) | |
| `rgb` | rgb | n/a | |
| `dots` | dots | solid `#f0883e` | λ 7 |
| `woven` | woven | ink0 `#f6d77a`, ink1 `#58a6ff` | λ 6 |

### 4.3 Bands

Band field `V = eq · n + 0.5`; band index `i = floor(V) mod k` per sub-sample, colour averaged; subject colour `avg(c_i) · ((1 - form) + form · shade(normal))`; background `comp(bg, bgInk, scene, bgAlpha)`; `out = finish(subject, background)`.

Params: `n` bands [20..120] = 60; `k` colours select {2, 3, 4}; `c1..c4` colours (M1: `c3` has `when` k in {3, 4}, `c4` when k = 4, so unused colours hide); `form` [0..0.5] = 0.12; `bg` colour; `bgInk` colour; `bgAlpha` [0..1].

| id | n | colours | bg / bgInk / alpha |
|---|---|---|---|
| `muted` (default, author's finalist) | 60 | `#d6be88`, `#9a4e3c`, `#0d1117` | `#0d1117` / `#8f5240` / 0.8 |
| `butter_brick` | 60 | `#f6d77a`, `#b5452f`, `#0d1117` | `#0d1117` / `#7d8590` / 0.45 |
| `sunset_cycle` | 64 | `#0d1117`, `#c2366e`, `#ff8a3d`, `#ffe6c2` | `#0d1117` / `#7d8590` / 0.45 |
| `coral` | 60 | `#ff6f59`, `#0d1117` | `#0d1117` / `#7d8590` / 0.45 |

### 4.4 Topo

Contour field `V = eq · n + 0.5` (the +0.5 keeps clipped flat regions between lines).

Params: `n` [20..120] = 60; `width` [0.5..3] = 1.4; `minorWidth` [0.5..3] = 1.2 (when two-tone); `majorEvery` [0..10] = 5; `minor` [0..1] = 0.6 (when ramp); `steep` [0.3..1.5] = 0.7; `gain` [0.5..1.5] = 1.0 (when ramp); `inkMode` {two-tone, ramp}; `majorInk`, `minorInk` (when two-tone); `ink0..2`, `inkMid` (when ramp); `bg`, `bgInk`, `bgAlpha`.

- `back = comp(bg, bgInk, scene, bgAlpha)`; subject below, then `finish(subject, back)`.
- **two-tone**: `Lmaj = lines(V, width, majorEvery, 0, steep)`, `Lmin = clamp(lines(V, minorWidth, 0, -, steep) - Lmaj)`; `subject = comp(comp(bg, minorInk, Lmin), majorInk, Lmaj)`.
- **ramp**: `L = gain · lines(V, width, majorEvery, minor, steep)`; `subject = comp(bg, ramp3(eq, ink0..2, inkMid), L)`.

| id | recipe (lab `topo_variants.py`) |
|---|---|
| `mono` (default) | two-tone: majors `#e6edf3`, minors `#7d8590`; bg `#0d1117`, scene `#7d8590` @0.5 |
| `accent` | ramp: minor 0.6, gain 1.05, ramp `#58a6ff`/`#bc8cff`/`#f778ba` mid 0.55; scene `#7d8590` @0.45 |

### 4.5 Deferred to after v0 (now specified)

Moiré `fringes` and `engraved`, topo `engraving` were deferred from v0 because they need a CLAHE-equalised luminance field and a multi-pass blur. Added on 2026-11-30: [looks.md](looks.md) section 3.7 (unit L5): fringes as a moiré style with a one-pass beat (no blur pass), the other two as looks `moire-engraved` and `topo-engraving` reading the `tone` field group ([engine.md](engine.md) section 4.2).

## 5. Parity tests {#parity}

The point: an objective target that says "the shader matches the lab", so nobody has to judge pixels by eye after every change.

`tests/parity/parity.spec.ts` (Chromium, drives the `?parity=1` page): load the fixture, `render`, `exportPNG(1024)`, area-downsample to 512 exactly as the goldens were, compare with `fixtures/<name>/golden/<effect>__<style>.png`. M1: `golden/index.json` lists each golden's effect, preset and overrides, so the test needs no naming convention; names are `moire__classic`, `bands__k3`, `bands__k4`, `topo__two-tone`, `topo__ramp`, `depth__scene`, `depth__subject-sunset`. Fixture `a` has the 7 the Python reference supports today (moiré radial/rgb/dots/woven come with their port in M2); `b` has moiré classic, bands k3, topo two-tone. Goldens for shader paths not ported yet run as `test.fixme`. M2: fixture `a` has all 11 (`moire__radial`, `moire__rgb`, `moire__dots`, `moire__woven` added) plus three that cover what no shader-path golden does: `moire__classic-solid` (mono preset, solid ink), `moire__classic-angle30` and `depth__subject-invert`. No `fixme` is left. `src/effects/goldens.test.ts` checks that the goldens cover every program variant and every select / boolean value the shader sees (only bands k = 2 is exempt: same code as k3 and k4), so a new style cannot land without a golden. `tools/export_fixtures.py --goldens NAME` re-renders the goldens from the committed fixture files without running the models (the existing goldens came out byte-identical). Results on both fixtures: blurred MAE at most 0.003/255 per channel on every golden but the 30° grating (0.013), p99 at most 0.1/255 (0.29 at 30°), at most 44 of 262,144 unblurred pixels off by more than 8 levels, on SwiftShader (CI) and on an Apple M3 (Metal). Limits tightened to MAE 0.25/255, p99 2/255 and 200 pixels over 8 levels: with the starting limits below, a single wrong constant (moiré `kd` 0.12 to 0.10: MAE 0.6, p99 10; bands `form`, topo `width` or `steep`, `bgAlpha`) still passed. Next to the parity run: `presets.spec.ts` (all 16 presets render) and `context-loss.spec.ts`.

- **One golden per shader path**, not per colour preset (sunset, mono and accent run the same code): depth scene + subject-sunset, moiré classic/radial/rgb/dots/woven, bands 3-colour + 4-colour, topo two-tone + ramp. About 11 goldens on fixture `a`; 3 (moiré classic, bands, topo) on fixture `b`.
- Comparison (node, `pngjs`): blur both with Gaussian sigma 0.75 px (at 512; patterns shift by a pixel at threshold crossings, and the blur compares what the eye sees), then per channel mean abs error <= 3/255. Also report the 99th percentile; start with a limit of 20/255 and loosen it with a note if it proves noisy.
- A coordinate test (thin grating at a known phase) runs first, so an off-by-half-pixel error fails loudly instead of as a vague tolerance miss.
- On failure write `actual`, `golden` and a diff heatmap to the Playwright report.

Goldens come from `tools/export_fixtures.py` via `explore/appref/render.py` `golden()`: fields derived from the **quantised** fixture data (`round(depth·65535)/65535`, `round(mask·255)/255`) as float32, rendered at 1024, converted to 8-bit with rounding, then area-downsampled to 512. Quantisation alone moves hundreds of pixels by > 8/255, so this matters for a 3/255 tolerance. They test the port, not the recipe change; M0 judged the recipe change by eye.

## 6. Acceptance

- [x] `derive.ts` unit tests: blur vs scipy on a delta and a step, percentile vs numpy values, rank, normals of a plane/sphere, the empty-mask and empty-background fallbacks. `app/src/render/derive.test.ts` (blur, rank, gradient, normals of a plane and a bump, both fallbacks, fields vs appref) and `app/src/core/numeric.test.ts` (percentiles vs numpy).
- [x] All 16 presets implemented; `EFFECTS` metadata matches this spec, including `when`. (M2)
- [ ] Parity tests pass in Chromium (CI); spot-checked once in Safari and Firefox. M2: Chromium passes on SwiftShader and on Apple M3 / Metal; Safari and Firefox not checked yet (no WebDriver for them on the build machine).
- [x] `render()` under 16 ms on an M-series laptop (`performance.now()` around the draw plus a sync: `fenceSync` + `clientWaitSync`, or a 1-pixel `readPixels`); derive under 1.5 s. M2: `tests/parity/perf.gpu.ts` (1-pixel `readPixels`), Apple M3: 0.8 to 1.8 ms median, at most 3.2 ms p95, every preset (two runs, one on a busy machine); derive 0.87 to 0.93 s in the worker.
- [x] Context loss recovery tested (`WEBGL_lose_context`). M2: `tests/parity/context-loss.spec.ts`.
- [x] `render/README.md`: pipeline diagram, how to add an effect (meta entry + shader + golden). M2: `app/src/render/README.md`.
