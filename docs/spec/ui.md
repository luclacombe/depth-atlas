# UI

Owns `app/src/ui/` (including shadcn components) and `tests/e2e/` UI specs. M1 builds a bare version (upload, crop, preview, export button); the M2 UI session builds the rest. Uses only `SignalsApi`, `CreateRenderer` / `Renderer` and `EFFECTS` from the contracts ([README.md](README.md#3-contracts-the-only-shared-code)), all passed in as props by `main.tsx`. The UI creates one renderer for the preview canvas (`createRenderer(canvas)`) and calls `render(effect, params)` on changes. With `?fixture=<name>` it skips upload/crop/compute and calls `renderer.setSignals(await loadFixture(name))`.

## 1. Flow

1. **Start**: a short pitch ("Turn your photo into a depth-made avatar. Runs entirely in your browser."), a drop zone / file button, and 3 example results (static `public/examples/*.webp`). Privacy line visible here: the photo never leaves your device; the models (about 35-125 MB, once) download from Hugging Face. M1: the text says "about 70 to 115 MB": the M0 spike measured ~114 MB for the WebGPU set (incl. the ORT wasm) and ~67 MB for the WASM set. If WebGL2 is unavailable (`createRenderer` throws `WebGL2Unavailable`), say so plainly here, with the browsers that work, instead of the drop zone.
2. **Crop**: `react-easy-crop`, square, with a round overlay showing what an avatar shows; pan + zoom by pointer, touch and keyboard. Starts as a top-centred square of side `min(W, H)`. "Continue".
3. **Processing**: progress per model download (MB loaded / total, first time only) and per stage; "Using slower mode" note when `backend` is `wasm`; cancel returns to crop.
4. **Editor**: the main screen (below). "New photo" and "Change crop" return to steps 1/2 (signals recomputed only if the crop changed).

## 2. Editor layout

Mobile first (single column), two columns from `md`:

- **Preview**: the render, square, as large as fits. Press-and-hold (or a toggle) shows the original crop for comparison.
- **Avatar rail**: the same render in circles at 296 (GitHub's profile size; CSS-scaled down to fit a 360 px screen), 96 and 40 px, shown on GitHub dark (`#0d1117`) and light (`#ffffff`) page backgrounds. Read-only. Images come from `renderer.toBitmap(size)`, refreshed at most about 5 times per second during slider drags and on release. This is the "will it work as an avatar" check, and the app's signature element.
- **Effect tabs**: Depth, Moiré, Bands, Topo (from `EFFECTS`), Moiré selected by default.
- **Preset chips** for the current effect; the active preset is highlighted until a param is edited ("Custom").
- **Controls**, generated from the effect's `Param[]`. A param with `when` is hidden unless its condition holds (for example `angle` only for moiré classic).
  `number` -> slider with value readout and keyboard steps; `color` -> swatch + native colour input + hex field; `select` -> segmented control (<= 4 options) or select; `boolean` -> switch.
  Group: first the 3-4 most important params (style, main colours, wavelength / count), the rest under "Advanced". This ordering list is the only per-effect knowledge in the UI.
- **Actions**: Shuffle, Reset, Copy link, Export.
  Shuffle = pick a random preset, then move each `number` param to a random value within ±25% of its range around the preset's value. Colours, selects and booleans keep the preset's values (random colours look bad; a random style changes the effect too much).

## 3. Behaviour

- State: one reducer `{ stage, source, crop, signalsReady, effect, params, presetId | 'custom' }`. Rendering is a side effect: on any params change, `requestAnimationFrame` -> `renderer.render(effect, params)`. Slider drags render every frame.
- URL hash holds `effect` + `params` (`encodeParams`); loading a URL with a hash applies it after signals are ready. The image is never put in the URL or storage.
- Export dialog: size 1024 (default) / 512 / 460; file name `portrait-lab-<effect>-<preset>.png`; download via an object URL. Note under the button: "GitHub crops avatars to a circle; the preview above shows roughly what it will look like."
- Errors from `SignalsApi` show inline with a retry; unsupported files say which types work.

## 4. Look and feel

- Dark theme only in v0, using the GitHub dark palette (`core/color.ts`). The avatar rail still shows the result on a light page background.
- Type: system UI stack; tabular numbers in readouts.
- Motion: only on state changes (tab switch, dialog), disabled with `prefers-reduced-motion`.
- The preview is the hero: controls never cover it on desktop; on mobile they sit in a bottom panel that scrolls.

## 5. Accessibility

- All controls reachable and operable by keyboard, visible focus rings, labels tied to inputs, slider `aria-valuetext` with units.
- Colour is never the only signal (active preset also has a check mark / `aria-pressed`).
- The preview canvas has an `aria-label` describing effect + preset.

## 6. Tests

- Vitest + Testing Library: control generation for each `Param` kind and for `when`; preset apply / "Custom" state; Shuffle stays in range; reducer transitions; URL hash round trip.
- Playwright e2e (`?fixture=a`): switch through all effects and presets, drag a slider, Shuffle, Copy link and reload restores the look, Export downloads a 1024 x 1024 PNG.
- One Lighthouse accessibility run before release, result recorded in the README.

## 7. Acceptance

- [ ] Full flow works with fixtures; no imports from `signals/` or `render/` internals, only the contracts and props.
- [ ] Controls are generated from `EFFECTS`; params hidden by `when` are never shown.
- [ ] Avatar rail on dark and light backgrounds at 296/96/40, throttled during drags.
- [ ] WebGL2-unavailable message shown when `createRenderer` throws.
- [ ] Works at 360 px width with no horizontal scroll.
- [ ] Tests above pass; Lighthouse accessibility >= 95.
