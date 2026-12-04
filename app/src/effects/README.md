# effects/

Looks: their data (params, presets, display text) and their shader programs. Specs: [looks.md](../../../docs/spec/looks.md) (the catalogue, §2 the shared kit, §5 reference and parity) and [engine.md](../../../docs/spec/engine.md) §6 (the `LookInfo` contract and its invariants).

| File | What |
|---|---|
| `meta.ts` | Index of the look data: `LOOKS`, `FAMILIES`, `isLookId`. DOM-free (the CLI imports it in Node). |
| `families/<family>.ts` | One family's `LookInfo`s. Pure data. |
| `families/<family>.gl.ts` | One family's programs (shader source + uniforms). |
| `programs.ts` | Index of the programs: `shaderInputs(look, params)` for the renderer. |
| `program-kit.ts` | `lookProgram`, the uniform rule (`autoUniforms`), light / hue / ramp uniforms, param readers. |
| `params-kit.ts` | Param factories: `azParam`, `elParam`, `bumpParam`, `bgParam`, `paletteParams`, `hueParam`, `satParam`, plus `numParam`, `colorParam` for the rest. |
| `palettes.ts` | `PALETTES`, the shared colour ramps. |
| `shaders/common.glsl` | v0's shared GLSL (fields T0 to T2, lines, comp, ...), before every program. |
| `shaders/lib/*.glsl` | The shared GLSL of looks after v0, before every `lookProgram` shader. |

v0's four looks (`depth`, `moire`, `bands`, `topo`) keep their hand-written programs with `#define` styles. Every look after them follows the pattern below; `normals` (`families/depth.*`, `shaders/normals.frag.glsl`, `explore/appref/looks_depth.py`) is the worked example.

## How to add a look

**1. Data** in `families/<family>.ts`: a `LookInfo` (id, label, family, `fields` it reads beyond the base set, `main` with at most 3 param ids, params, presets) appended to the family's array. Build params with the factories in `params-kit.ts` (`bgParam` already hides in scene mode). `presets[0]` is the default look with `params: {}`; others list only what differs; every value sits on its param's step grid. Add `formula` (one or two display lines, Unicode, `n_x` for a subscript), a `hint` on every param and a `symbol` where the maths names one. `meta.test.ts` checks the invariants (engine.md §6.3; display text only for being non-empty where given).

**2. Shader** in `shaders/<look>.frag.glsl`: a `main()` writing `fragColor`. Available without imports: `common.glsl` (`pixelIJ()`, `T0` to `T2`, `slope`, `comp`, ...) and `lib/` (`T3`, `shade(n, L)`, `rim(n, p)`, `bumped(n, bump)`, `ramp(stops, n, t)`, `onBg(rgb, bg, mask)`, `hsv2rgb`, `recolour(c, rot, sat)`, `contour(v, vl, vr, vu, vd, width, ij)`, `bayer8(x, y)`). Lib functions take uniforms as arguments, so the shader declares every uniform it uses, named by the rule:

| Param | Uniform |
|---|---|
| number `foo` | `uniform float uFoo;` |
| colour `foo` | `uniform vec3 uFoo;` (0..1) |
| boolean `foo` | `uniform bool uFoo;` |
| select `foo` | `uniform int uFoo;` (option index; map it to a value in the shader) |
| select with `palette: true` | `uniform vec4 uRamp[8]; uniform int uRampN;`, used as `ramp(uRamp, uRampN, t)`; for `custom` built from `rampStart`, `rampMid`, `rampEnd` (no uniforms of their own) |
| `az` and `el` (always both) | `uniform vec3 uLight;`, used as `shade(n, uLight)` |
| `hue` (`hueParam`) | `uniform vec3 uHue;`, used as `recolour(c, uHue, uSaturation)` |

A field group's sampler (`uRelief`, `uEdges`, `uF0`, ...) is declared by the shader too; the renderer binds it by name when the look lists the group in `fields`. One program per look: selects are int uniforms, never `#define`s. A param id whose uniform the rule already uses (glow's `light` next to `az` / `el` is `uLight` twice) or that names a sampler (`relief`) throws: rename the param.

**3. Program** in `families/<family>.gl.ts`: `lookProgram(INFO, src)` appended to the family's array. Uniforms the rule does not cover go in a third argument, `(p) => ({ uSkyRamp: ... })`; an extra may not reuse a rule name. `programs.test.ts` fails if a declared uniform is not set or the reverse, if one is declared but never read, if a hidden param (`when`) leaks into the uniforms, or if an active param changes nothing.

**4. Python twin** in `explore/appref/looks_<family>.py` (copy `looks_depth.py`): the recipe in numpy with the helpers of `looks_common.py` (same names as the GLSL), float32 where the shader is. `LOOKS` maps the look id to `Look(fn, defaults, presets)` in app param names and app preset ids; `GOLDENS` lists the goldens per fixture; `render` is `looks_common.render(LOOKS, ...)`.

**5. Goldens** (looks.md §5 point 3): each look's default on fixture a, one per select or boolean value that switches a code path, one look per family on b, the other-mode goldens of looks.md §5 on c. Write them with `uv run --project explore python tools/export_fixtures.py --goldens a` (then `b`, `c`): the families' goldens go to `golden/index-<family>.json`, and v0's PNGs must come out byte-identical (`git status` shows only your new files). `goldens.test.ts` checks coverage; its `NO_GOLDEN` list holds the exemptions (owned by L0: ask for a new one in your report).

**6. Lab regression** (looks.md §5 point 2): a pytest in `explore/tests/test_looks_<family>.py` comparing the twin at its default with the lab function on the same fields, on fixtures a and b (copy `test_normals_matches_round2_normal_map` in `test_looks.py`). Measure the gap first, record it in the PR, then commit the tolerance. `explore/tests/test_looks.py` already checks every module's contract, that its a and b goldens regenerate byte-identical and that each preset differs from the default by over 10/255.

The lib helpers were checked once on the GPU against `looks_common.py` (L0 PR), but no committed golden runs `ramp`, `shade`, `rim`, `hsv2rgb`, `recolour`, `contour` or `bayer8` until a look uses them: your default goldens are their first regression test.

**7. Parity**: `CI=1 E2E_DEV_PORT=... E2E_PROD_PORT=... npx playwright test tests/parity/parity.spec.ts -g <look> --project dev` runs your goldens through the real shaders (v0 thresholds: MAE 0.25/255, p99 2/255, at most 200 px over 8 levels).

**8. Contact sheet** for the owner's taste check: `uv run --project explore python tools/contact_sheet.py <out.png> <look> ...` renders every preset on fixtures b and c, labelled. Write it outside the repo.
