# Looks after v0 (M6)

Status: spec, 2026-11-30. The 23 lab looks that are not in the app yet, the two TEED ink looks from M4 and the three CLAHE looks v0 deferred, as 25 new app looks and one new moiré style next to v0's four looks. Contracts (`LookInfo`, families, `main`, `fields`, conditions on the subject mode) are in [engine.md](engine.md) section 6; field groups in engine.md section 4. Lab sources: `explore/round2.py` (the 28 lab looks), `explore/m4_looks.py` (browser DINO recipe, ink prototypes), contact sheet `research/m4/looks.webp`.

## 1. Catalogue

| Family | Look id | Label | Lab source | Fields beyond base | Unit |
|---|---|---|---|---|---|
| Depth | `depth` | Depth | v0 | | v0 |
| Depth | `normals` | Normals | `normal_map` | | L0 |
| Depth | `relief` | Relief | `raw_relief` | `relief` | L3 |
| Lines | `moire` | Moiré | v0 (`moire_hd`, `moire_radial`, `moire_rgb`) | | v0 |
| Lines | `topo` | Topo | v0; new preset `sunset` (`topo_hd`) | | L2 |
| Lines | `bands` | Bands | v0 | | v0 |
| Lines | `terrain` | Terrain | `terrain_hd` | | L2 |
| Lines | `moire` style `fringes` | Moiré (fringes) | `moire4.fringes` (v0 deferred) | | L5 |
| Lines | `moire-engraved` | Engraved moiré | `moire4.engraved` (v0 deferred) | `tone` | L5 |
| Lines | `topo-engraving` | Engraving | `topo_variants.engraving` (v0 deferred) | `tone` | L5 |
| Shading | `clay` | Clay | `clay_hd` | | L1 |
| Shading | `studio` | Studio | `clay_studio` | | L1 |
| Shading | `chrome` | Chrome | `clay_chrome` | | L1 |
| Shading | `foil` | Foil | `clay_foil` | | L1 |
| Shading | `scan` | Scan | `clay_scan` | | L1 |
| Shading | `engraved` | Engraved | `clay_engraved` | | L1 |
| Shading | `xray` | X-ray | `clay_xray` | | L1 |
| Shading | `glow` | Glow | `sunset_hd` | | L1 |
| Print | `dither` | Bayer dither | `bayer_hd`, `clay_dither` | | L2 |
| Print | `ink` | Ink | `new_ink` (M4) | `edges` | L2 |
| Print | `ink-topo` | Ink topo | `new_ink_topo` (M4) | `edges` | L2 |
| Features | `dino` | Features | `dino_hd` | `dino` | L4 |
| Features | `dino-patches` | Feature patches | new (replaces `dino_texture`, owner 2026-12-02) | `dino` | L4 |
| Features | `dino-blocks` | Feature blocks | `dino_blocks` | `dino` | L4 |
| Features | `dino-clay` | Feature clay | `clay_dino` | `dino` | L4 |
| Features | `dino-moire` | Feature moiré | `dino_moire` | `dino` | L4 |
| Features | `dino-topo` | Feature topo | `dino_topo` | `dino` | L4 |
| Fourier | `fourier-rgb` | Phase | `fourier_rgb` | `fourier` | L3 |
| Fourier | `fourier-swap` | Swap | `fourier_swap` | `fourier` | L3 |
| Fourier | `fourier-band` | Band-pass | `fourier_bandpass` | `fourier` | L3 |

29 looks: v0's 4 and 25 new (`dino-patches` is new rather than a lab look, by the owner's choice), plus a `fringes` style of v0's moiré. All 23 lab looks not in v0 are covered (`topo_hd` as a preset of v0's topo, `bayer_hd` and `clay_dither` as one `dither` look) except `dino_texture`, replaced by `dino-patches` (near-identical to `dino`). The three looks v0 deferred ([effects.md](effects.md) section 4.5) are added on the owner's decision of 2026-11-30 (section 3.7). `FAMILIES` order = the table's order. Families and labels were settled in the UX session (engine.md UX decision 11). Ids are stable; changing labels or grouping is data.

Why this grouping: a family is what the user would compare side by side. Shading looks are all "a lit material on the subject", Lines all draw lines from depth, Features all colour by what DINO sees, Print imitates a printing process. A user who likes one look in a family will try its neighbours.

## 2. Shared building blocks (unit L0)

Everything here is used by at least two looks; it lives in `effects/palettes.ts`, `effects/params-kit.ts`, shared GLSL (`effects/shaders/lib/*.glsl`, prepended like v0's `common.glsl`) and `explore/appref/looks_common.py`.

### 2.1 Fields in GLSL

Base textures as v0 plus `uT3` (`lumN`, `ds`); each look binds only its groups (engine.md 4.3). Notation below: `eq`, `mask`, `n = (nx, ny, nz)`, `lumN`, `ds` from the base textures at the pixel; `X`, `Y` the integer pixel index at 1024 (as v0's moiré; the lab's `xx`, `yy`).

### 2.2 Light

Lab light vectors become two params, so the light is a dial and not three numbers:

- `az` azimuth, degrees, [-180..180] step 1; `el` elevation, degrees, [5..90] step 1.
- `L = (cos el · cos az, cos el · sin az, sin el)` in the normal's frame (x right, y down, z toward the viewer), computed in TS and passed as `uLight` (vec3).
- `shade(L) = clamp(dot(n, L), 0, 1)` (lab `shade`), `rim(p) = clamp(1 - nz, 0, 1)^p` (lab `rim`).
- Lab vectors as az / el: `clayshade` (-0.7, -0.5, 0.55) = (-144.46°, 32.59°) → defaults **-144, 33**; studio key (-0.8, -0.4, 0.45) = (-153.43°, 26.72°) → **-153, 27**. The rounding moves `L` by under 0.01. Integer degrees because nobody tunes a light to a tenth of a degree; the lab regression (section 5) passes the exact lab angles to the Python twin, so the rounding does not eat into its tolerance.

`bump` (shared factory, number [0.25..2] step 0.05, default 1): scales `nx, ny` before renormalising, so normals look like the derive constant `k = 500` were `500 · bump`. Exact, because `n ∝ (-k gx, -k gy, 1)`. Used by normals and the clay family where listed. (Not called `relief`: that is a look, a field group and the `uRelief` sampler, and the uniform rule would map a `relief` param onto the same name.)

### 2.3 Palettes

`PALETTES: Record<string, { label: string; stops: [pos: number, hex: string][] }>`, at most 8 stops, positions increasing from 0 to 1, linear interpolation in sRGB values (lab `ramp`, `np.interp`). A palette param is a select with `palette: true` whose options are palette ids; the shader gets `uRamp` (vec4[8]: rgb, position) and `uRampN`. GLSL `ramp(t)` clamps `t` to 0..1.

| id | Stops | From |
|---|---|---|
| `grey` | `#000000` @0, `#ffffff` @1 | v0 depth |
| `sunset` | `#140c28` @0, `#6e1e5a` @.35, `#e65a3c` @.6, `#fab45a` @.85, `#fff0d2` @1 | v0 depth, lab `SUNSET` |
| `accent` | `#58a6ff` @0, `#bc8cff` @.55, `#f778ba` @1 | v0 topo accent |
| `terrain` | `#28463c` @0, `#78965a` @.3, `#dcc88c` @.55, `#be7850` @.8, `#faf5f0` @1 | lab `terrain_hd` |
| `bayer` | `#0e0c22` @0, `#eb5f3c` @.5, `#f8ecd6` @1 | lab `bayer_hd` |
| `ember` | `#0e0c22` @0, `#ff965a` @1 | lab `clay_dither` |
| `gameboy` | `#0f380f` @0, `#306230` @.33, `#8bac0f` @.67, `#9bbc0f` @1 | new |
| `ink-topo` | `#0d1117` @0, `#e65a3c` @.6, `#ffecc8` @1 | M4 `new_ink_topo` |
| `mono` | `#0d1117` @0, `#e6edf3` @1 | v0 colours |

v0's depth `palette` select (grey, sunset) gets `palette: true`; its shader keeps its own constants (no golden changes).

**Custom palette** (owner, 2026-12-04: three fixed ramps and no way to make your own was the template-versus-customise problem in miniature). Every palette select ends with `custom` ("Custom"), and `paletteParams(ids, def)` adds three colour params after it, `rampStart`, `rampMid`, `rampEnd`, shown only when the palette is `custom` (`when`). They default to the default palette's colours at 0, 0.5 and 1 (`sampleStops`), so no default and no golden changes. The auto-uniform rule turns them into the same `uRamp` / `uRampN` as a 3-stop palette at positions 0, 0.5, 1, so every ramp look takes them with no shader change; v0 depth reads them as `uLow`, `uMid`, `uHigh` behind `uCustom`. The editor seeds them from the palette on screen when Custom is picked (its colours at 0, 0.5 and 1: exact for 3-stop palettes, close for the others), unless they were already changed. Hidden custom colours do not count as an edit (`isEdited` skips params their `when` hides). Labels "Palette start / middle / end", matching the swatch read left to right. Three stops, not a gradient editor: enough to make any two- or three-colour ramp, and a stop editor can come later if it is missed. Tests: `rampUniforms('custom', bayer's colours)` equals `rampUniforms('bayer')`; on the GPU, black / mid grey / white draws as `grey` (depth and relief).

### 2.4 GLSL helpers

- `contour(v, width)`: the lab's anti-aliased lines at integer values of `v`: `f = |v - round(v)|`, `w = |∂v/∂x| + |∂v/∂y| + 1e-4`, `clamp(1 - f / (w · width))`. The derivatives are `np.gradient`'s: central differences inside, one-sided on the border rows and columns, computed from neighbouring texels (not `dFdx`, which works on 2 x 2 pixel blocks and would not match). A look computes `v` at the pixel and its four neighbours, so `v` must be a cheap function of texels.
- `onBg(rgb, bg) = rgb · mask + bg · (1 - mask)` (lab `on_bg`). With `bg = #000000` it equals the lab's `rgb · mask`, so every lab look that multiplies by the mask gets a `bg` param for free.
- `hsv2rgb`: matplotlib's `hsv_to_rgb` (foil).
- `recolour(c, hue, sat)`: rotate `c` by `hue` degrees around the grey axis (Rodrigues rotation about (1,1,1)/√3), then `grey + sat · (c' - grey)` with `grey = mean(c')`, clamped. `hue 0, sat 1` is the identity (exactly: the TS side passes an identity matrix). Gives every features look a hue and saturation dial on the PCA colours, which are otherwise fixed by the photo.
- `bayer8(X, Y)`: the lab's `bayer(8)` matrix indexed `[Y mod 8][X mod 8]`, `(b + 0.5) / 64`.

### 2.5 Uniforms and programs

New looks use one rule instead of hand-written uniform code: param `foo` becomes uniform `uFoo` (number → float, color → vec3 in 0..1, boolean → bool, select → int option index; a shader that needs the option's value maps the index itself, for example dither's `cell = 1 << uCell` for {1, 2, 4}), except a palette select (→ `uRamp`, `uRampN`) and `az` / `el` (→ `uLight`). A look may add extras in its program file (chrome's sky pair, dither's palette). One program per look, no `#define` variants (selects are int uniforms), so goldens cover selects only where they switch a real code path (section 5). v0's four programs keep their defines.

Files per family: `effects/families/<family>.ts` (the `LookInfo` data, DOM-free, importable in Node) and `effects/families/<family>.gl.ts` (programs: shader source + extras), `effects/shaders/<look>.frag.glsl`. `effects/meta.ts` and `effects/programs.ts` are indexes that concatenate the family arrays. U1 and L0 create all six family files as stubs (engine.md section 11), so a look unit only fills its own family's files.

### 2.6 Param factories (`params-kit.ts`)

`azParam(default)`, `elParam(default)`, `bumpParam()`, `bgParam(default)` (colour with `when: [{ subject: ['person', 'object'] }]`), `paletteParams(ids, default)` (the palette select with `custom`, and its three colours), `hueParam()` ([0..359] step 1, default 0, unit `deg`), `satParam()` ([0..2] step 0.05, default 1). Plain functions returning `Param` objects; they exist because 20 looks repeat these exact params.

## 3. Looks

Format per look: recipe (shader, on base fields unless noted), params (`id` [range] default; step 0.01 unless the param is a count ("step 1") or in degrees (step 1); **bold** = in `main`, in that order), presets (first is the default, `params: {}`). "bg" is `bgParam` (hidden in scene mode). Defaults reproduce the lab look (section 5). Colours are the lab's 0..1 values written as hex (rounded to the nearest 1/255).

Each look also gets `formula`, one or two display lines written from its recipe here, and each param a `hint` (one sentence) and, where the maths names it, a `symbol` (engine.md 6.2). They are display text: the owner checks them on the contact sheet, tests only check they are not empty.

### 3.1 Depth family

**normals**: `onBg(n' · 0.5 + 0.5, bg)` with `n'` = `n` scaled by bump.
Params: **bump** [0.25..2] 1; **bg** `#000000`.
Presets: `default`; `soft` (bump 0.5, bg `#0d1117`).

**relief** (field `relief`): `onBg(ramp(R), bg)` with `R` = the relief field.
Params: **palette** {grey, sunset} grey; **invert** false (`R → 1 - R` inside the subject); **bg** `#000000`.
Presets: `default`; `sunset` (palette sunset, bg `#0e0c22`).

### 3.2 Lines family

**topo**: v0 unchanged; new preset `sunset` approximating the lab's `topo_hd` (5-stop sunset ramp, 70 lines, majors every 5): ramp ink, n 70, width 1.1, minor 0.6, gain 1.15, majorEvery 5, ink0 `#6e1e5a`, ink1 `#e65a3c`, ink2 `#fff0d2`, inkMid 0.55, bg `#0e0c22`, bgAlpha 0. An approximation (v0's ramp has 3 stops), so no regression check; same code path as v0's `accent`, so no new golden. Owner taste check.

**terrain**: `t = floor(eq · n) / n`; `c = ramp(t) · (0.4 + 0.8 · shade)`; `c *= 1 - contour · contour(eq · n, width)`; `onBg(c, bg)`.
Params: **n** [8..48] step 1, 24; **contour** [0..1] 0.55; **palette** {terrain, sunset, grey} terrain; width [0.5..2] 0.9; az -144; el 33; bg `#ede6d1`.
Presets: `default`; `night` (palette sunset, bg `#0d1117`, contour 0.7).

### 3.3 Shading family

Every look in this family shades the subject with `shade` (and `rim`) and puts it over `bg`. All take `bump` as an advanced param (default 1) except glow.

**clay**: `onBg(tint · (ambient + (1 - ambient) · shade), bg)`.
Params: **az** -144; **el** 33; **tint** `#f5ebdb`; ambient [0..0.5] 0.12; bump; bg `#000000`.
Presets: `default`; `terracotta` (tint `#e0875f`, bg `#0d1117`, az -120).

**studio**: three coloured lights: `key · shade(Lkey) + fill · shade(Lfill) + rimColour · rimGain · rim(2.5)`, `Lfill` = the lab's (0.7, 0.1, 0.7) normalised (fixed, opposite side of the key).
Params: **key** colour `#ff9e52`; **fill** colour `#731f6b`; **rimColour** `#33d9ff`; az -153; el 27; rimGain [0..2] 1.3; bump; bg `#080610`.
Presets: `default`; `cool` (key `#9ecbff`, fill `#3b1f73`, rimColour `#f778ba`).

**chrome**: mirror: `r = 2 nz · n - (0, 0, 1)`, `t = -ry`; `env = t > 0 ? ramp(sky, t) : ramp(ground, -t)`; `env += exp(-60 |t|) · horizon`; `env += glare · clamp(dot(r, Lh))^80` with `Lh` the lab's (-0.5, -0.7, 0.5) normalised (fixed); `onBg(env, bg)`.
Params: **sky** select {sunset, ice} sunset (each a fixed sky + ground ramp pair in `families/shading.gl.ts`: sunset sky `#ffaa5a` @0, `#f55a46` @.15, `#781e64` @.45, `#140a32` @1, ground `#965046` @0, `#3c2332` @.4, `#19121e` @1; ice sky `#e6f4ff` @0, `#7cc4ff` @.2, `#2a4a8c` @.5, `#0a1024` @1, ground `#5a6470` @0, `#1c222c` @.4, `#0a0c10` @1); **glare** [0..3] 1.5; **horizon** `#ffe6b3`; bump; bg `#0a0814`.
Presets: `default`; `ice` (sky ice, horizon `#ffffff`, bg `#05070c`).

**foil**: thin-film hue: `a = 0.6 nx + 0.4 ny + 1.8 (1 - nz) + 0.5 eq`; `hsv2rgb(fract(a · hueScale), saturation, clamp(0.35 + 0.75 · shade))`; `onBg`.
Params: **hueScale** [0.5..3] 1.3; **saturation** [0..1] 0.55; **az** -144; el 33; bump; bg `#0c0c12`.
Presets: `default`; `pastel` (saturation 0.3, hueScale 0.8).

**scan**: structured light: `stripes = sin(2π (X / lambda + ds · K)) > 0`; `c = colour · (0.25 + 0.75 · shade) · stripes + rim(3) · rimLevel`; `onBg`.
Params: **lambda** [4..16] 9 (unit px); **K** [10..60] 30; **colour** `#8cd9ff`; rimLevel [0..0.5] 0.15; az -144; el 33; bump; bg `#04060c`.
Presets: `default`; `fine` (lambda 5, K 45, colour `#e6edf3`).

**engraved**: `base = tint · (0.2 + 0.8 · shade)`; `l = contour(eq · n, 1)`; `c = base · (1 - lineDepth · l) + lineInk · l`; `onBg`.
Params: **n** [20..90] step 1, 45; **lineDepth** [0..1] 0.75; **tint** `#f7e6c7`; lineInk `#57380f`; az -144; el 33; bump; bg `#14100e`.
Presets: `default`; `etching` (tint `#e6edf3`, lineInk `#000000`, lineDepth 0.9, bg `#0d1117`).

**xray**: `e = 0.9 · rim(power) + fill · shade`; `onBg(colour · gain · e, bg)`.
Params: **colour** `#66ffe6`; **power** [0.5..4] 1.4; **fill** [0..0.5] 0.12; gain [0.5..2] 1.2; az -144; el 33; bump; bg `#02060a`.
Presets: `default`; `amber` (colour `#ffb347`).

**glow**: `onBg(ramp(eq) · (base + lightGain · shade), bg)`.
Params: **palette** {sunset, accent, terrain} sunset; **lightGain** (label Light) [0..1] 0.4 (not `light`: the uniform rule would map it onto `uLight`, which `az` / `el` set; L0 made that collision throw); **az** -144; base [0..1] 0.7; el 33; bg `#0e0c22`.
Presets: `default`; `accent` (palette accent, bg `#0d1117`).

### 3.4 Print family

**dither** (lab `bayer_hd` and `clay_dither`; uses `T3`): per pixel source `t`: `depth`: `((1 - lumMix) · eq + lumMix · lumN) · mask`; `light`: `(ambient + (1 - ambient) · shade) · mask`. Then the cell: average `t` over the `cell x cell` block containing the pixel (cv2 `INTER_AREA` at an integer factor is this block mean), `q = floor(avg · (levels - 1) + bayer8(X div cell, Y div cell)) / (levels - 1)`, `ramp(clamp(q))`. Same value for every pixel of a block (the lab's nearest upsample).
Params: **palette** {bayer, ember, gameboy, mono} bayer; **levels** [2..6] step 1, 3; **cell** select {1, 2, 4} 2; source select {depth, light} depth; lumMix [0..1] 0.25 (when source depth); ambient [0..0.5] 0.08 (when source light); az -144, el 33 (when source light).
Presets: `default` (= `bayer_hd`); `clay` (source light, levels 2, palette ember: `clay_dither`); `gameboy` (levels 4, palette gameboy, cell 4).

**ink** (field `edges`): `e = clamp(edges · weight) · ((1 - depth) + depth · eq) · clamp(mask + outside)`; `mix(ink, paper, 1 - e)`.
Params: **weight** [0.5..3] 1.6; **depth** [0..1] 0.65; **ink** `#14121e`; paper `#f4ecdc`; outside [0..1] 0.25 (when subject person, object).
Presets: `default`; `night` (ink `#f4ecdc`, paper `#14121e`).

**ink-topo** (field `edges`): `c = contour · contour(eq · n, width) · mask`; `e = clamp(edges · weight)`; `ramp(max(c, e))`.
Params: **n** [10..80] step 1, 40; **weight** [0.5..3] 1.4; **palette** {ink-topo, mono, sunset} ink-topo; contour [0..1] 0.55; width [0.5..2] 0.9.
Presets: `default`; `mono` (palette mono).

### 3.5 Features family (field `dino`)

`g = (g0, g1, g2)` and `r = (r0, r1, r2)` from `uD0` / `uD1`, each already normalised (engine.md 4.2). Every features look applies `recolour(·, hue, saturation)` to the feature colour; hue and saturation are factory params (main in most features looks, as marked), bg is advanced. The colours depend on the photo, so the presets change the treatment, not fixed colours.

**dino**: `onBg(recolour(g), bg)`. Params: **hue** 0; **saturation** 1; bg `#000000`. Presets: `default`; `shifted` (hue 120).

**dino-patches** (owner, 2026-12-02: replaces the lab's `dino_texture`, which rendered within 0.5/255 of `dino` because bicubic upscaling already smooths the patch grid): the model's own view, one flat tile per DINO patch. `G` = the patch grid size of the features tensor (37 for the 518 input); tile `(i, j) = (floor(X · G / 1024), floor(Y · G / 1024))`; its colour is `r` read at the tile's centre pixel `(floor((i + 0.5) · 1024 / G), floor((j + 0.5) · 1024 / G))`, where the bicubic upscale passes through the patch value; `onBg(recolour(r_tile), bg)` with the pixel mask. No lab counterpart, so no lab regression; parity against the twin as usual. Params: **hue**; **saturation**; bg `#000000`. Presets: `default`; `muted` (saturation 0.5, bg `#0d1117`).

**dino-blocks**: block `(floor(X · 3 / 64), floor(Y · 3 / 64))` of `uBlocks` (48 x 48, exact for 1024 / 48 nearest-neighbour indexing as cv2 `INTER_NEAREST` does it); `blockMask > 0.5 ? recolour(b) : bg`. Params: **hue**; **saturation**; bg `#000000`. Presets: `default`; `shifted` (hue 200).

**dino-clay**: `onBg(recolour(g) · (0.2 + 0.95 · shade), bg)`. Params: **az** -144; **el** 33; **hue**; saturation; bump; bg `#08080c`. Presets: `default`; `side` (az 180, el 20).

**dino-moire**: `s = 0.5 + 0.5 sin(2π (Y / lambda + d · K))` with `d = D1.a` (= `blur(eq · mask, 1)`); `onBg(recolour(g) · (0.25 + 0.85 s), bg)`. Params: **lambda** [3..10] 5 (px); **K** [4..20] 10; **hue**; saturation; bg `#000000`. Presets: `default`; `fine` (lambda 3.5, K 14).

**dino-topo**: `l = contour(D0.a · n, width)` (`D0.a` = `blur(g0, 2)`); `onBg(recolour(g) · (base + l), bg)`. Params: **n** [10..60] step 1, 28; **hue**; **saturation**; width [0.5..2] 1.2; base [0..0.5] 0.15; bg `#06060a`. Presets: `default`; `dense` (n 48).

### 3.6 Fourier family (field `fourier`)

**fourier-rgb**: `c = (F0.r, F0.g, F0.b)^gamma` (phase-only reconstructions of lum, eq, nx), channels permuted by `order`.
Params: **gamma** [0.3..1] 0.55; **order** select {rgb, gbr, brg} rgb.
Presets: `default`; `gbr` (order gbr).

**fourier-swap**: `ramp(F0.a^gamma)` (amplitude of the photo, phase of the depth).
Params: **palette** {sunset, accent, grey} sunset; **gamma** [0.5..2] 1.
Presets: `default`; `accent` (palette accent).

**fourier-band**: `r` = the band channel of `F1`; `clamp(r) · ramp(0.2 + 0.8 eq) · gain`.
Params: **band** select {low, mid, high} mid (precomputed, engine.md 4.2: the band is a select so a param never triggers CPU work); **palette** {sunset, accent, grey} sunset; **gain** [0.5..2] 1.2.
Presets: `default`; `fine` (band high).

### 3.7 CLAHE looks (unit L5; v0 deferred them)

Two read the `tone` field group (engine.md 4.2: CLAHE of the softened luminance, the lab's `lum01`), which reuses U4b's CLAHE port; fringes needs no new field. They use v0's shared pieces ([effects.md](effects.md) section 3: `lines`, `scene`, `finish`, `comp`, `ramp3`), v0's moiré phase field `F` and v0's supersampling.

**moiré style `fringes`** (lab `moire4.fringes`): mostly the beat pattern, a hint of the carrier. A style of v0's `moire`, because it uses exactly moiré's params (`lambda`, `Ks`, `kd`, `Kb`, `tilt`, `angle`, `bgDim`, the inks, `bg`) and needs no field. Per sub-sample, with v0's `u`, `v`: `p = (0.5 + 0.5 sin(2π u/λ)) · (0.5 + 0.5 sin(2π (u/λ + v/λ · tilt + F)))`; `beat = clamp(2.6 · (0.25 + 0.125 cos(2π (v/λ · tilt + F))))`; `out = comp(bg, ink, (0.75 beat + 0.25 p) · dim)`. The lab blurs `p` with σ = 0.7λ instead (the multi-pass blur v0 deferred it for). That blur removes the carrier and sum-frequency terms of `p` (attenuated by `exp(-2π² · 0.49)` ≈ 6e-5 at frequency 1/λ) and keeps the difference term, which is the `cos` above, so the shader computes it in one pass. It differs where `F` changes within a few pixels (silhouettes), so its lab regression is approximate. `sin` takes `fract` of its argument first (v0's large-argument rule). Moiré's `when` lists gain `fringes` for `tilt`, `angle`, `bgDim`, `inkMode` and the inks.
New moiré presets: `fringes` (style fringes, ramp `#b5452f`, `#f6d77a`, `#fff5e1`, mid 0.6, bgDim 0.3: the lab look); `fringes-accent` (style fringes, ramp `#58a6ff`, `#bc8cff`, `#f778ba`, mid 0.55).

**moire-engraved** (field `tone`; lab `moire4.engraved`): line thickness from the photo, so features come back through the moiré. `D = clamp(lineMin + lineGain · (1 - toneSoft))` (`toneSoft` = the second `uTone` channel); per sub-sample at θ = 0: `P = [fract(Y/λ) < D] AND [fract(Y/λ + X/λ · tilt + F) < D]`; `out = comp(bg, ink, P · dim)`. A separate look, not a moiré style, because it reads a field group (a look's needs are static, engine.md section 1).
Params: **lambda** [3..10] 5 (px); **lineGain** [0..0.7] 0.45; **ink** `#e6edf3`; lineMin [0..0.5] 0.25; Ks [4..20] 11; kd [0..0.4] 0.12; Kb [0..12] 6; tilt [0..0.05] 0.015; bgDim [0..1] 0.35 (when subject person, object); bg `#0d1117`.
Presets: `default` (the lab look); `paper` (ink `#2a1d2e`, bg `#f1e8d6`, bgDim 0.5).

**topo-engraving** (field `tone`; lab `topo_variants.engraving`): contour weight from the photo's darkness. `V = eq · n + 0.5`; `width = widthMin + widthGain · (invertTone ? tone : 1 - tone)`; `L = lines(V, width, 0, -, 1.0)`; `sub = comp(bg, ink, L)`; `back = comp(bg, bgInk, scene, bgAlpha)`; `out = finish(sub, back)`.
Params: **n** [20..120] step 1, 75; **widthGain** [0..4] 2.6; **ink** `#2a1d2e`; widthMin [0.2..2] 0.5; invertTone false; bg `#f1e8d6`; bgInk `#8f8270` (when subject person, object); bgAlpha [0..1] 0.5 (when subject person, object).
Presets: `default` (the lab look); `dark` (invertTone true, ink `#e6edf3`, bg `#0d1117`, bgInk `#7d8590`: the lab's `gh_engraving`, without its 0.95 ink alpha).

## 4. v0 looks: metadata added in U1

| Look | family | fields | main (order) |
|---|---|---|---|
| `depth` | depth | [] | style, palette, invert |
| `moire` | lines | [] | style, lambda, ink0, ink1, Ks |
| `bands` | lines | [] | n, k, c1, c2 |
| `topo` | lines | [] | inkMode, n, majorInk, minorInk, ink0, ink1 |

These are v0's `MAIN_PARAMS` lists unchanged; U1 moves them into the look data (with the looks themselves, into `families/depth.ts` and `families/lines.ts`). How many the UI shows first stays a UI constant: 3 from M8 (v0: 4; engine.md UX decision 2). U1 also adds `when: [{ subject: ['person', 'object'] }]` to v0 params that only change the area outside the subject (for example topo `bgInk` and `bgAlpha`, moiré `bgDim`), checking each against the v0 shader. Goldens do not change: they render in person mode.

## 5. Reference and parity

v0's pattern, extended. Each look unit:

1. **Python twin** in `explore/appref/looks_<family>.py`: the recipe of section 3 in numpy on appref's fields (v0 derive + the new groups), in float32 where the shader is float32.
2. **Regression vs the lab**: a pytest renders each new look at its default and compares with the lab function (`round2.py`, or `m4_looks.py` for ink and DINO) on the same fields (v0 depth-derived normals, the browser DINO recipe), with the lab's exact light vectors passed to the twin as float angles (the twin does not snap to the step grid): MAE <= 1/255, max <= 4/255 per channel. What is left is hex-rounded colours, at most 0.5/255 per channel by construction; still, each look unit first measures the gap on fixtures a and b and records it in its PR, and only then commits the tolerance (tighter if the numbers allow; a look that cannot meet 1/255 is reported, not loosened silently). Approximate, recorded but not gated: moiré `fringes` (one-pass beat, section 3.7). Exempt: `topo` `sunset` (an approximation by design) and `dino-blocks` (components 3 to 5 have close eigenvalues, and the lab's float32 SVD can rotate them differently from the twin's float64 eigensolver; parity against the twin still holds it exactly); dither's `light` source is checked against `clay_dither` with its lab constants.
3. **Goldens**: `tools/export_fixtures.py --goldens` renders, on fixture `a`, each look's default plus one golden per select value that switches a code path (dither source light; moiré `fringes`, a new define; topo-engraving `dark` for `invertTone`; fourier-rgb is one path for all orders). v0's moiré goldens must not change. Each family's goldens are listed in `golden/index-<family>.json` (written by its appref module through the export registry, engine.md section 11), with an optional `subject` (default `person`). Fixture `c` (the cat) adds 6 goldens in other modes: `depth` subject-sunset, `clay`, `dino`, `ink` in `object` mode and `clay`, `bands` in `scene` mode. Fixture `b`: one look per family.
4. **`goldens.test.ts`** (extended by L0): every look has a golden at its default; every select and boolean value that changes the program's code is covered; exempt: selects with `palette: true` (looks after v0; v0 depth's palette still switches a code path), chrome `sky`, fourier-rgb `order`, fourier-band `band` (uniform-only choices that cannot break separately). Dither `cell` is not exempt: its value is the bound of the block loop, so it gets goldens at 1 and 4 besides the default 2.
5. **Parity**: the v0 thresholds (MAE 0.25/255, p99 2/255, at most 200 pixels over 8 levels), Chromium on SwiftShader in CI and by hand on Metal.

What could break parity, and the rule that keeps it:

- Field groups computed in float64 JS vs numpy: the groups' unit tests (engine.md section 11, U4b, U4c) hold each channel to MAE 1e-5 (Fourier, relief) or 1e-4 (DINO) before any look uses them.
- `contour` on neighbouring texels: the reference uses `np.gradient` on the same float32 field.
- `pow` and `exp` on the GPU differ by a few ulp: below the thresholds (v0's moiré and topo already use them).

## 6. Acceptance

- [ ] All 25 new looks and the moiré `fringes` style render through `?dev=looks` on fixtures a, b, c and on a real photo in Chrome (WebGPU) and with `&backend=wasm`.
- [ ] `meta.test.ts` invariants (engine.md 6.3) hold for all 29 looks; `goldens.test.ts` green.
- [ ] Parity green on fixtures a, b, c; regression vs the lab green.
- [ ] Each look's two presets are visibly different (an automated check: mean absolute difference over 10/255 between preset renders) and passed the owner's taste check.
- [ ] Frame time of the heaviest look (dither cell 4, dino-topo) recorded on the M3 and on SwiftShader; compile time of all 29 looks' programs recorded.
- [ ] The v0 UI is unchanged without `?looks=all`.
