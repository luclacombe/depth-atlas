# UI

Status: spec, 2026-11-30, from the UX session's design canvas "Depth Atlas UX", page "v2 Lab" (private Claude artifact https://claude.ai/artifact/1ZK9ahVGoMxesEs76xKvJf), agreed with the owner after three rounds. Replaces the v0 UI spec. Built in M8 ([engine.md](engine.md) section 11). Until then the v0 UI stays as it is; the v0 decisions that carry over are marked "kept from v0".

Owns `app/src/ui/` (including shadcn components) and `tests/e2e/` UI specs. Uses only the contracts: `CreateEngine` / `Engine`, `ModelStore`, `LOOKS` / `FAMILIES` / `PALETTES` and `core/params.ts`, passed in or imported as data ([README.md](README.md#3-contracts-the-only-shared-code)). The UI knows nothing per look except `MAIN_MAX`.

## 1. Who it is for

A personal project that shows the maths and the ML behind each image, not a consumer filter app. Most users know some ML. Three ways to use it, served by one screen through progressive disclosure:

1. **Pick**: browse looks on a sample photo, open your own, pick a look and a preset, export.
2. **Tweak**: the look's main parameters, presets as starting points, randomise with a seed.
3. **Experiment**: every parameter, the intermediate fields, two looks composed, the recipe as JSON, link and CLI command.

Tone: calm and precise. Name the models and algorithms, show the formula and the fields. Keep words, numbers and badges to what a decision needs: no stat lines, no per-stage timings, no tag clouds. Sizes and timings appear only where the user decides something (a download confirm, the model library).

## 2. Screens

### 2.1 Home

Redesigned 2026-12-04, twice. First pass: on landing you could not tell what the tool does, what you can do or how to start. Second pass (owner, same day): picking a look and then pressing a button somewhere else felt disconnected, and picking has little value anyway, since once a photo is open every look is one tap away in the editor (the base fields are computed once; a look switch takes 90 to 240 ms, plus a one-time download for DINOv2 or BiRefNet looks). So the home has no selection: it shows, then offers one action. Show, don't tell. Everything on it is static (`tools/export_images.py` renders `looks/` and `fields/` from fixture b), so browsing downloads no model.

- **Header**: "Depth Atlas" and three plain links: Models (the model library), Command line (the README section) and GitHub, the two that leave the site marked ↗.
- **Lead**: "Redraw a photo from what neural networks see in it." / "Depth, subject mask and features are estimated in your browser, then a shader draws a look from them. The photo never leaves the device."
- **The strip** (the hero): `photo → field → look`, three squares joined by arrows, as a diagram (nodes are data, arrows are steps), with mono captions. The look square is a **fast slideshow of every look** (1.2 s each, catalogue order, a 160 ms crossfade; the clock starts once the look on screen has loaded, so on landing the next look's preload never competes with the LCP image, and each step waits for the next images; once round, then it rests on the look it started on), captioned with the look's label, family and position (`4/N`), with previous, pause/play and next buttons (WCAG 2.2.2). Stepped by hand, the caption is a polite live region; while playing it is silent. The middle square follows it: the field the look on screen reads, from `LookInfo.fields` (`dino` features with DINOv2, `fourier` spectrum, `edges` TEED, `relief` normals, otherwise depth with Depth Anything V2). From 768 px one row, the squares capped by the viewport height (36, 36 and 42 vh); phone: photo → field in a row, the look full width under them.
- **Autoplay** only on a fresh visit: not under reduced motion (the arrows step instead), not after a recipe link (it shows the link's look, paused), not with a photo open, not in an automated browser (the e2e specs, Lighthouse). Hovering the strip or the button with a mouse holds it; a touch or keyboard focus there stops it, so the button opens the look the visitor was looking at.
- **"Try it with your photo"**: one large filled button right under the strip (full width on phones; light grey on the background, the page's only filled button), opening the photo with the look on screen. On phones it stays at the bottom of the screen until its place under the strip scrolls into view (on a 390 × 844 screen the strip alone fills the first screen). A dropped or pasted photo also opens with the look on screen. With a photo open, "Back to the photo" beside it, and the button and the tiles go straight back to that photo with the look. Desktop adds "or drop or paste an image anywhere".
- **All looks**: every look as a tile by family (a 4-column wrap on phones), each a button that opens the photo with that look. One line says so, and that looks are switched in the editor once a photo is open.
- Footer: source and licences.

Directions considered in the first pass: a before/after slider (hides the field, the point of the tool) and a two-column workbench (an editor before the editor; at 390 px the old layout again).

### 2.2 Open and crop (kept from v0, changed)

File button, drop zone and paste. Crop with `react-easy-crop`, square (no round overlay: the profile-picture circle is no longer the centre of the design). Unsupported files say which types work. WebGL2 missing and other `createEngine` errors: a plain message with the error text and Reload, as v0. The top-level error boundary stays.

### 2.3 First run: the pipeline running

Shown when `setPhoto` takes longer than about 1 s (first run, or WASM); otherwise the editor opens directly. It is the loading screen of the first run, not a tutorial.

- A square image that shows each field as soon as it exists: the photo, then depth, mask, eq, normals, then the output, crossfading (no motion with `prefers-reduced-motion`).
- Under it a bare step list, mono, one line each, a mark per state (done ✓, current ›, pending blank): `fetch depth-anything-v2-small`, `fetch modnet`, `depth`, `mask`, `derive`, `upload fields`, `render`. Fetch lines are omitted when the model is cached. A fetch line in progress shows a thin progress bar under it, no numbers.
- Cancel returns to crop. Errors replace the current step's mark with a message and Retry (v0's `ModelLoadFailed` and `OutOfMemory` texts kept). No explanation paragraph; the backend shows only as a one-line note when it is WASM ("WASM backend: about 10 times slower").

### 2.4 Editor

Desktop, three columns; phone, one column (2.6).

**Header**: "Depth Atlas" (to home); "+ Compose"; "Recipe"; "Export PNG" (primary). No file name, backend or timing line (owner: too much).

**Subject** (top of the right column, and of the phone's control column): a labelled segmented control `Person | Whole photo | Main object ↓` (the ↓ marks a download; tooltips give model and size) and one line saying what the choice does: "A model finds the people in the photo. The look draws on them; the rest becomes the background." / "No mask: the look draws on the whole photo." / "A model finds the main object in the photo. ..." (owner, 2026-12-04: `person | scene | object` in the header did not say what they change). Values in links and the CLI stay `person`, `scene`, `object`. The line follows the look: "the rest takes the background colour" for looks with a `bg` param, "the rest goes dark" otherwise, and the Fourier looks (no mask) say they draw on the whole photo whatever the subject. The control is labelled by the visible "Subject" and described by the line.

**Look rail** (left): families as small caps headings, looks as rows (26 px thumbnail, label). Looks whose model is not downloaded carry ↓. Saved recipes appear at the top under "Saved" once there are any.

**Preview** (centre):
- Field tabs over the preview: `output` (the look), `image`, `depth`, `eq`, `mask`, `normals`, and the groups this photo has computed (`edges`, `dino`, `spectrum`). Picking a tab shows that field through a fixed colour map (engine dependency D1). One mono caption under the preview names the field and its source ("depth: Depth Anything V2 Small"), nothing more.
- Hold to compare (kept from v0): button over the preview, pointer or Space / Enter held, shows the crop.
- A look whose groups are not ready shows its preparation inline in the preview (2.3's step list, short), or the download confirm (3.3).

**Inspector** (right):
1. Look label, preset name, "edited" mark once a param differs from the preset; a "Σ Formula" button at the right.
2. The look's formula, one or two lines, STIX Two italic (engine dependency D2), **folded by default** behind that button (owner, 2026-12-04: cool, but it took the first screen, worst on phones); opening it is remembered on the device. Parameters keep their symbols, so with the formula open each slider still maps to a term.
3. Preset chips (every preset of the look; `presets[0]` first).
4. The first `MAIN_MAX` visible params of `main` that are not colours, open (a look whose `main` is all colours, studio, shows its first other params).
5. **Colours**, open: the palette (swatches, then Custom with its three colours when chosen, looks.md 2.3) and every visible colour param in `params` order: inks, background, paper (owner, 2026-12-04: the background and the ink change the picture as much as any slider, and were folded under "All parameters" for 25 of 29 looks).
6. "All parameters": the rest, folded, in `params` order.
7. Randomise (seed shown, "seed 4821") and Reset.

A param row: symbol (if any) and label, a number field with unit, a slider under them. Hints are tooltips (and `aria-describedby`), never visible text.

### 2.5 Compose

Two looks combined, presented as an equation so the user sees what each look contributes (the owner did not understand mixing until it was shown this way).

- A row of three images: **A** (base look) `+` **B** (second look) `=` **C** (the result). A and B have a look picker on their label (▾).
- Under A and B a mono tag says which part is taken. In `chroma` mode the A image shows only A's luma (grey) and the B image only B's chroma (colour at constant brightness): for moiré + features, the stripes come from moiré and the colour per region from DINOv2's first three PCA components. In the other modes both show in full.
- Controls: `B gives` = `chroma | multiply | over`; `where (m)` = `all | subject | background`; `α` slider 0..1.
- Formula: `C = lerp(A, X, α·m)` and one line for X: chroma `X = (Y(A), CbCr(B))`, multiply `X = A ⊙ B`, over `X = B`. Y and CbCr are BT.601 YCbCr.
- The inspector edits the selected layer (click A or B). The recipe panel sits on the right.

Only two layers. More would need a layer list and blend order, for little gain. "Single look" returns to the editor with A.

### 2.6 Phone editor

Header: back, look label · preset, Recipe, Export. Preview full width, field tabs and the caption under it, then the inspector as one scrolling column: Subject, the Formula button (folded), preset chips, main params, Colours, "All parameters +", "Compose +". The preview and its tabs stick under the header and shrink as the page scrolls, one pixel per pixel, down to 55 % of the width (at most 40 % of the window's height, for landscape phones), then stay while the controls scroll beneath, so a slider's effect is always in view; scrolling back to the top grows them again (owner, 2026-12-04). The canvas keeps its full size and is scaled with a transform, so scrolling never resizes or redraws it (`lib/shrink.ts`); a scroll-padding keeps a keyboard-focused control clear of the stuck preview. Looks are picked from a sheet opened by tapping the look label. Compose on phone: the A + B = C row at 110 px per tile above the preview, controls in the sheet.

### 2.7 Recipe

A recipe is everything needed to redraw the image on any photo, never the photo.

Recipe panel (button in the editor; always open in Compose) with tabs:
- `json`: the canonical form, `{ v: 1, subject, a: { look, preset?, params }, b?: { look, preset?, params }, mode?, where?, mix? }`; `params` lists only values that differ from the preset.
- `link`: the app URL with the hash (section 4).
- `code`: the hash's query string, base64url, for pasting (same content as the link).
- `cli`: `npx depth-atlas render photo.jpg --recipe '<code>' -o out.png` (needs `--recipe`, dependency D5).

Copy and Paste buttons. Paste accepts any of the four forms. "Save" stores it in `localStorage` under a name; saved recipes show in the look rail. Storage failure (private mode) hides Save, nothing else.

### 2.8 Model library ("Models" in the header)

One row per catalogue entry: label, task, licence, state (not downloaded, downloading with progress, ready, evicted), size, Download or Delete, and the upstream credit. One example image per model: the field it produces on fixture b (depth, mask, edges, the DINO PCA colours; for BiRefNet the object mask on fixture c). The evicted notice shows once, as engine.md 7.2. Not drawn on the canvas yet; owner review in M8.

### 2.9 Export (kept from v0, simplified)

Dialog with size 1024 / 512 / 460, editable file name `depth-atlas-<look>-<preset|custom>.png` (sanitised, `.png` enforced), Download. A small round preview stays in the dialog as an option ("as avatar"), not in the editor. Errors inline with Try again.

### 2.10 Templates and discovery (open: proposal for the owner, 2026-12-04)

Not built. The owner's notes: 29 looks are too many as equals; some are the same technique with other settings or colours, some are two looks combined (Feature clay, Feature moiré, Feature topo); keep them, as templates, because they are good starting points and the CLI names them; but where templates live, how they are found and how one plays with them is undecided, and the look rail (a list by technique family) is not the right way to discover and experiment.

The audit (Opus, 2026-12-04): 19 looks draw something of their own; 10 are templates of another look: presets (studio and X-ray of clay, glow of terrain, topo engraving of topo), views (feature patches and blocks of features) and two-look combinations (engraved = clay × topo, ink topo = ink × topo, feature clay = features × clay, feature moiré = features × moiré). Feature topo is not a combination: it draws contours of the first feature component, not of depth.

Proposal to discuss:
- **Two kinds of entry.** A *look* is a technique (19). A *template* is a named starting point: a preset of one look, or a two-layer recipe. Old ids stay valid everywhere (links, saved recipes, `--look` in the CLI) and resolve to their template.
- **Grouped by the field a look reads** (Depth, Normals, Edges, Features, Spectrum), the grouping the home strip, the field tabs and the download cost already use; then **Combinations**.
- **Where templates show:** a look's own templates as its preset chips (as now, more of them); combinations as their own group and on home; a picked combination opens compose with both layers set, which also teaches compose.
- **Discovery instead of a rail:** open questions. A grid of thumbnails of the current photo (each look drawn small on your own picture, not the sample) would make picking a look itself an experiment; a "variations" strip (Randomise shown as several small results to pick from) would make exploring params visual; "mix with…" from any look would make combinations discoverable. Each needs its own cost check (thumbnails of the photo are a render per look, cheap on the GPU once the fields exist).
- **Customise, not only pick** (the custom palette, the colours section) is the pattern for every fixed choice: a template is where you start, never the only option.

## 3. Behaviour

### 3.1 State

One reducer: `{ stage, source, crop, subject, a: Layer, b?: Layer, mode, where, mix, field, selected: 'a' | 'b' }` with `Layer = { look, presetId | 'custom', params }`. Rendering is a side effect: on change, `requestAnimationFrame` → `engine.render(...)` (or the blend call, D3). Slider drags render every frame. Each look keeps its last params for the session (kept from v0).

### 3.2 Randomise

As v0's Shuffle, made reproducible: from a seed (a 4-digit integer, shown), a seeded PRNG (mulberry32) picks each `number` param within ±25% of its range around the current preset's value; colours, selects and booleans keep their current values (the palette and colours the user chose; owner 2026-12-04), so a seed repeats its numbers. The params go into the recipe, the seed does not (it only lets the user repeat a draw). Reset returns to the preset.

### 3.3 Downloads and subject mode

- `web-default` models (depth, MODNet, TEED) download without asking, with progress (2.3).
- Before a `web-optional` model (DINOv2-small 44.4 MB, BiRefNet-lite 114.8 MB): an inline confirm in the preview with model label, size and licence: "Download DINOv2-small (44.4 MB, Apache-2.0)?" Download / Cancel. Then `store.download`, then `prepare`. Size from `readiness()`.
- Subject mode starts at `person`. `subjectFound: false` shows one line over the preview: "No person found" with buttons Scene and Object.
- Object mode is desktop only (engine.md 3.3: BiRefNet needs 3 to 5 GB while it runs): `object` is shown only where `(pointer: fine)` matches, and its confirm adds "Desktop only: uses about 4 GB of memory for a few seconds." On a phone, a link with `s=object` falls back to person with a one-line note.
- A link with `s=object` on a device without BiRefNet shows the confirm; Cancel falls back to person with a one-line note.

### 3.4 URL hash

v0's `e=<look>&p=<base64url>` plus `&s=scene|object`, as engine.md 6.4. Compose adds `e2`, `p2`, `mix` and `mm=chroma|multiply|over`, `mw=all|subject|background` (defaults chroma, subject; omitted when default). `pr` and `pr2` carry the preset ids (omitted for the first preset), so a link restores the preset chip and its "edited" mark (engine.md 6.5, the recipe codec). The address bar follows the editor via `history.replaceState`, debounced 400 ms (kept from v0). Old links decode unchanged.

## 4. Look and feel

- Dark only. Tokens: background `#0F1012`, panel `#15171A`, line `#25282D`, text `#E4E6E9`, secondary `#B8BDC4`, muted `#8E949C`, faint `#5F656D`, accent `#8AB4F8` (selection, focus, primary button outline). Muted text on the background is 6.2:1, so it passes AA for small text; faint is for pending steps only.
- Type: IBM Plex Sans (UI), IBM Plex Mono (ids, fields, steps, numbers), STIX Two Text italic (formulas, symbols). Self-hosted through `@fontsource` packages (no third-party requests, matching the privacy line). Tabular numbers in readouts.
- Radius 2 to 4 px, 1 px lines, no shadows, no gradients in chrome. The images are the only colour (the home's one filled button is light grey, 2.1).
- Motion only on state changes, the first-run crossfade and the home slideshow (2.1); none with `prefers-reduced-motion`.
- Responsive: phone first; the three editor columns from `lg`; no horizontal scroll at 360 px.

## 5. Accessibility

- Keyboard for everything; visible focus ring in the accent colour; labels tied to inputs; slider `aria-valuetext` with units; formula symbols have text alternatives ("lambda, wavelength").
- Field tabs and format tabs are `tablist`s; subject mode, compose mode and where are `radiogroup`s.
- Colour is never the only signal: selected tiles have `aria-pressed` and an outline; step states have a mark.
- The preview has an `aria-label` with look, preset and field.

## 6. Tests

- Vitest + Testing Library: controls from `main` and `MAIN_MAX`, `when` (including subject conditions) hides params; preset apply and the "edited" mark; seeded randomise is deterministic and in range; recipe round trip (json ↔ link ↔ code) including compose fields; hash decode of v0 links; the reducer.
- Playwright e2e (`?fixture=a`): browse looks on home (the slideshow's arrows and the middle field, autoplay and pause, none under reduced motion or on a link; "Try it" and a tile open their look), open the fixture, switch looks and presets, field tabs, drag a slider, randomise and reset, compose moiré + features in chroma mode, copy a link and reload restores it, export downloads a 1024 x 1024 PNG; a fake store for the download confirm.
- Lighthouse accessibility before release, score in the README.

## 7. Acceptance

- [x] Home browses every look on the sample photo with no download.
- [x] First run shows the step list and the fields as they arrive; cached runs open the editor directly.
- [x] Editor: field tabs, formula, presets, main params, all parameters, randomise with seed, subject mode with download confirm.
- [x] Compose: A + B = C with the three modes, where and α; the recipe reproduces it from a link.
- [x] No per-look knowledge in `app/src/ui/` beyond `MAIN_MAX`; no imports from engine, signals or render internals.
- [x] Works at 360 px with no horizontal scroll; tests above pass; Lighthouse accessibility >= 95.

## Decisions the engine depends on

Answers to the engine's open questions (now [engine.md "UX decisions"](engine.md#ux-decisions)), then what the UI needs that the engine spec does not have yet (D1 to D5). The engine session decides how; these are requests.

1. **Look picker.** As the default: families, then looks, then preset chips (in the inspector, not the picker). Static thumbnails from fixture b, 256 px, `app/public/looks/<look>.webp`. The home page uses the same thumbnails and a larger render (768 px) per look for the hero, from the same script.
2. **Controls budget.** `MAIN_MAX = 3` (v0 had 4). The v0 looks' `main` lists stay as they are; the UI shows their first 3 visible params. At least 2 presets per look, as the default.
3. **Download consent.** As the default: automatic for `web-default`; an inline confirm with label, size and licence before a `web-optional` model.
4. **Subject mode.** As the default: person on start; `s=` in links; when `subjectFound` is false, offer scene and object.
5. **Dead controls in scene mode.** Hidden, as the default.
6. **Palette params.** Kept: `palette: true` selects are drawn as gradient swatches from `PALETTES`, with the palette label as the accessible name.
7. **Param hints.** Wanted, as tooltips: add the optional `hint` on `ParamBase`. Also wanted (D2): an optional `symbol` on `ParamBase` (for example `λ`, `K_s`), written as plain text with `_` for a subscript; params without one show only the label.
8. **Model library screen.** Changed: one example image per model, the field it produces on fixture b (fixture c for BiRefNet), instead of two example photos. Sizes from the catalogue. The evicted notice as 7.2.
9. **Live thumbnails.** No; static thumbnails.
10. **Progress for lazy steps.** As the default. The first-run list (2.3) needs `EngineProgress` to identify: each model download, each model run (depth, mask), derive, and the upload of base fields. If `upload fields` is not a separate event today, the UI marks it done with `derive`.
11. **Look and family names.** Families: **Depth, Lines, Shading, Print, Features, Fourier** ("Clay" becomes "Shading": the family is lit materials, of which clay is one; "AI colour" was rejected by the owner). Labels as looks.md section 1, except `fourier-band` **Band-pass** (not "Ripples") and `dither` **Bayer dither** (not "Dither"): the audience knows the terms, and they say what the look does. Ids unchanged.

New requests:

- **D1 Field views.** The editor and the first-run screen show intermediate fields. Needed: a way to draw a field into the preview canvas, for example `engine.renderField(field: 'image' | 'depth' | 'eq' | 'mask' | 'normals' | 'edges' | 'dino' | 'spectrum')`, with fixed mappings (grey for scalars, `½n + ½` for normals, PCA 1 to 3 as RGB, log magnitude for the spectrum). Groups are drawn only when computed; the UI does not prepare a group just to show it. On the first-run screen the UI calls it after each `EngineProgress` step.
- **D2 Formula and symbols.** An optional `formula: string[]` on `LookInfo` (one or two display lines, Unicode, `_x` for a subscript), filled from looks.md section 3 recipes, and `symbol` on params (Waits on UX 7). Missing formula: the inspector shows nothing there. Formulas are display text only and are checked by the owner's taste review, not by tests.
- **D3 Blend.** engine.md 6.5 made concrete: `render2(a: {look, params}, b: {look, params}, mode: 'chroma' | 'multiply' | 'over', where: 'all' | 'subject' | 'background', mix: number)`; both looks prepared; C as in 2.5 with `m` = 1, the mask, or 1 − mask. `exportPNG` and `toBitmap` export the composite after a `render2`.
- **D4 Channel views for compose.** In chroma mode the A and B tiles show A's luma and B's chroma. Either `toBitmap` on a single look plus the conversion done in the UI on a small canvas (256 px, cheap), or a renderer option. UI side is enough; listed so the engine session knows.
- **D5 CLI recipe.** `render --recipe <json file | link | code>` in [local.md](local.md) section 9, so the `cli` tab is a working command. Until then the tab shows the equivalent `--look --preset --params-json` command for a single look and is hidden for compose.
