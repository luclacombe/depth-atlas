# 02 - 2D generative / mathematical / noise-based transforms driven by extracted signals

Date: 2026-11-27. Method: ~12 web searches plus prior knowledge. Evidence labels: [V] = link surfaced in search this session; [K] = from my own knowledge, link/artist not re-verified this session; [?] = unverified guess. Search was shallow on "named examples" (search engine returned papers and tutorials more than gallery pieces), so artist attributions are marked.

Read-at-40px key: a 40px circle has ~1200 px of area. Fine line work (hatching, string art, stipples under 1px) collapses to grey mush. What survives: a big bright/dark silhouette, a strong two-tone face/background split, one or two bold shapes (eyes, hair mass), thick coherent strokes. So the best avatars here are *bold, high-contrast, few-level* renderings; fine-detail techniques only pay off at large size, so they need a "thick mode" (fewer, fatter marks) to be useful.

---

## Technique cards

Signals: D = depth, N = normals, M = subject mask/alpha, L = luminance/colour, E = edges/structure tensor, F = face landmarks.

### 1. Anisotropic Kuwahara painterly (structure-tensor oil paint)
- Looks like: a smooth oil painting; flat colour regions with crisp, flow-following edges, no noise. Warm sunset light stays intact.
- Pipeline: Sobel -> smoothed structure tensor -> eigen-orientation + anisotropy -> elliptical 8-sector Kuwahara kernel (polynomial weights) -> optional XDoG edge overlay.
- Signals: L, E (optionally N/D as a replacement tensor source).
- Route: GPU fragment shader, 3-4 passes, real-time. Blender compositor has an implementation to crib from.
- Effort S-M. Novelty 2. Reads@40: 4 (flat colour blocks survive downscale well).
- Refs: Kyprianidis, Kang, Doellner 2009 https://diglib.eg.org/handle/10.2312/CGF.v28i7pp1955-1963 [V]; polynomial weights (Kyprianidis, Kang 2010) https://www.umsl.edu/~kangh/Papers/kang-tpcg2010.pdf [V]; Blender impl https://projects.blender.org/blender/blender/pulls/110786/files [V].
- Best-in-class tweak: compute the tensor from the *normal map* rather than luminance so brush strokes wrap the face form, not the lighting.

### 2. XDoG / Flow-XDoG ink-and-tone (graphic novel portrait)
- Looks like: bold ink contours + solid black/white tonal shapes, like a woodcut or comic panel. The single most 40px-friendly "filter".
- Pipeline: two Gaussians (sigma, k*sigma) -> difference with tau -> soft threshold (phi, epsilon). Flow-XDoG smooths along edge tangent flow. Add mask to isolate subject on a flat colour.
- Signals: L, M, E.
- Route: GPU shader (separable blurs), real-time. Effort S. Novelty 2. Reads@40: 5.
- Refs: Winnemoeller, Kyprianidis, Olsen 2012 https://users.cs.northwestern.edu/~sco590/winnemoeller-cag2012.pdf [V]; browser demo https://github.com/alexpeattie/xdog-sketch [V]; Flow-XDoG/MXDoG variants https://umsl.edu/~kangh/Papers/kang_ijig_2021.pdf [V, as surfaced; relation not checked].

### 3. Depth ridgeline portrait ("Unknown Pleasures" face)
- Looks like: ~40-80 white lines on black, each displaced vertically by depth, with hidden-line occlusion; the face emerges as a relief mountain range. Iconic, instantly graphic.
- Pipeline: sample depth per scanline; y = y0 - k*D(x,y0); fill below each line with background to occlude; optional line thickness by luminance; mask clips to a circle.
- Signals: D (L for stroke weight, M for cropping).
- Route: Canvas 2D (trivial) or SVG for plotter export. Effort S. Novelty 3 (known look, face-specific is fresher). Reads@40: 3 (needs <=30 thick lines; at 40px reads as striped bust).
- Refs: ridge-line / Joy Division background and terrain variants https://github.com/flxn/topojoy [V], https://www.r-bloggers.com/2019/07/recreating-unknown-pleasures-graphic-2/ [V]. Portrait-specific examples were not found [unverified that a famous one exists].
- Tweak: oblique projection at 20-30 deg tilt instead of pure vertical, and colour lines by sunset gradient (warm ramp) for the GitHub avatar.

### 4. Single-line TSP / weighted-Voronoi stipple tour
- Looks like: one unbroken scribble whose density draws the face; reads like continuous-line art.
- Pipeline: weight map (1 - L, boosted by D edge/contour) -> weighted Voronoi relaxation (Secord) or LBG splitting -> TSP tour (nearest neighbour + 2-opt / Or-opt; linkern offline) -> draw as one polyline, optionally smooth with Catmull-Rom.
- Signals: L, M, D (as weight modifier).
- Route: JS in a Web Worker for ~5-10k points (2-opt in WASM); GPU Lloyd via jump-flooding possible. Effort M. Novelty 3. Reads@40: 2 at fine scale; 4 if ~1500 points with thick 1.5px line.
- Refs: Kaplan & Bosch TSP art https://cs.uwaterloo.ca/~csk/other/tsp/ [V], paper https://cs.uwaterloo.ca/~csk/publications/Papers/kaplan_bosch_2005.pdf [V]; StippleGen https://www.evilmadscientist.com/2012/stipplegen-weighted-voronoi-stippling-and-tsp-paths-in-processing/ [V]; 2022 robotic-pen paper https://arxiv.org/pdf/2210.07592v4 [V]. Original Secord software no longer distributed [V].
- Note: stippling is already on the team's list; the *tour* is the novelty.

### 5. Physarum (slime-mould) trails seeded by luminance
- Looks like: glowing vein networks, bright tendrils gathering into the face, eyes and highlights as hubs; organic and luminous.
- Pipeline: agents with 3-sensor steering on a trail map; deposit weight and/or food-attraction field = L or inverted D; mask = agents confined/respawned; render trail through warm colour ramp; run 300-600 steps.
- Signals: L (food), M (boundary), D (deposit strength: nearer = brighter).
- Route: WebGL2/WebGPU compute, 1-4M agents real-time (tutorial/impl: https://maximilianklein.github.io/showcase/physarum [V], https://apps.amandaghassaei.com/gpu-io/examples/physarum/ [V], https://github.com/Bleuje/interactive-physarum [V]). Effort M. Novelty 4. Reads@40: 3 (thick-trail setting with strong mask silhouette gets 4).
- Image-driven portraits specifically: no verified WebGPU example found [unverified but mechanism is straightforward].

### 6. Flow-field hatching streamlines (normals set direction, tone sets density)
- Looks like: pen-and-ink engraving where hatch lines wrap the cheekbones and jaw; cross-hatch appears in shadow.
- Pipeline: direction field from N (rotate tangent 90 deg or use principal-curvature-like direction from depth Hessian); evenly-spaced streamlines (Jobard-Lefer) with spacing = f(L); second layer at +60 deg where L dark; clip to M.
- Signals: N, L, M (+D for line weight).
- Route: JS/canvas (streamline placement ~1-2 s, fine in Worker); or offline Python. Effort M. Novelty 3 (4 when driven by *predicted normals* rather than luminance gradient). Reads@40: 2 (needs thick-mode).
- Refs: Hertzmann & Zorin "Illustrating smooth surfaces" https://cs.nyu.edu/~dzorin/papers/hertzmann2000iss.pdf [V]; depth<->normal utilities https://github.com/yertleturtlegit/depth-from-normals [V].

### 7. Line Integral Convolution (LIC) "brushed" portrait
- Looks like: smeared, comb-like brushed-metal / fur texture that follows the face; shimmering silk. Colour from source modulated by LIC texture.
- Pipeline: vector field = N xy or tensor eigenvector; LIC of noise along streamlines (length ~15-30 px); multiply/blend with L; animate by phase-shifting kernel (OLIC).
- Signals: N or E, L.
- Route: GPU shader (fixed-step integration, ~30 taps), real-time and animatable. Effort S. Novelty 3. Reads@40: 3.
- Refs: Cabral & Leedom 1993 https://cs.brown.edu/courses/cs237/2000/1999/cabral.pdf [V]; Stalling & Hege fast LIC [V via search, link in results: https://opus4.kobv.de/opus4-zib/files/165/SC-94-37.pdf].
- Tweak: noise = Poisson-disc/blue noise → "fur of light" look; or noise = stipples to give streaked stipple.

### 8. Gray-Scott reaction-diffusion with image-driven parameters
- Looks like: Turing spots/stripes/labyrinths filling the head; feed/kill vary per pixel so cheeks are spots, hair is stripes, lit side is dense.
- Pipeline: seed with mask; map f,k from L or D (and diffusion anisotropy from N for directional stripes); run 3-10k iterations; threshold/shade.
- Signals: M, L/D (parameter map), N (anisotropy direction).
- Route: GPU ping-pong shader, several hundred iterations per frame; fine. Effort M. Novelty 3 (listed; the *spatially varying + anisotropic* version is the upgrade). Reads@40: 4 with large-scale pattern.
- Refs: Karl Sims RD tutorial https://www.karlsims.com/rd.html [K, not re-verified]; slime/RD on curved surfaces (CGF) https://diglib.eg.org/bitstream/handle/10.1111/cgf14697/v41i7pp519-527.pdf [V, as hit].

### 9. String art (nail-and-thread) portrait
- Looks like: hundreds of straight thread chords across a circle, forming a graphic grayscale face. Natively circular: ideal for a round avatar.
- Pipeline: N pins (200-360) on circle -> greedy: pick next chord that most reduces error vs target (weighted by L and M), draw with alpha, repeat 2-5k lines. Importance weight boosts eyes (F) and edges.
- Signals: L, M (D to bias which regions are "darker"), F (importance).
- Route: JS in Worker or WASM; precompute chord line-pixel lists; 3k lines ~ seconds. Offline Python is trivial. Effort M. Novelty 4 (nobody expects it as an avatar; circle fits). Reads@40: 3 (tones read, strings vanish; sparse high-contrast white-on-black helps).
- Refs: Birsak et al. 2018 https://www.cg.tuwien.ac.at/research/publications/2018/Birsak2018-SA/Birsak2018-SA-preprint.pdf [V]; Bridges 2022 greedy https://archive.bridgesmathart.org/2022/bridges2022-63.html [V]; Balletti blog https://gabrieleballetti.github.io/posts/2022-07-29-string-art [V]; McDaniel https://mikelmcdaniel.github.io/blog/2023-06-14/string-art [V].

### 10. Differential growth line, image-gated
- Looks like: one coral-like folded line that fills the silhouette, tight and dark where the face is dark, loose where bright.
- Pipeline: closed polyline seeded at the mask boundary; node repulsion + edge springs + split; growth rate/rest length modulated by L; stay inside mask.
- Signals: M, L, (N: align folds).
- Route: JS (spatial hash), real-time to ~20k nodes; WebGPU possible. Effort M-L. Novelty 4. Reads@40: 3.
- Refs: Anders Hoff / Inconvergent https://inconvergent.net/2016/shepherding-random-growth [V]; repo (archived) https://github.com/inconvergent/differential-line [V as hit]. Image-steered portraits specifically: not found [unverified].

### 11. Weighted Voronoi / Delaunay mosaic with edge-snapped cells
- Looks like: stained glass: cells from stipple points, each filled with its mean sunset colour, borders black; at small sizes becomes bold colour blocks.
- Pipeline: weighted Lloyd with weight = f(L, D-gradient) -> Voronoi -> fill mean colour -> lead lines. Seeds stronger along E.
- Signals: L/colour, E, M, D (cell size).
- Route: JFA shader real-time; or d3-delaunay in JS. Effort S-M. Novelty 2-3. Reads@40: 5 (low cell count).
- Ref: Secord/Kaplan weighted Voronoi above [V].

### 12. Depth-aware wave interference / moiré
- Looks like: concentric rings or line gratings whose phase is shifted by depth, so the face appears as moiré fringes (optical-illusion portrait); sunset hue in fringes.
- Pipeline: two gratings g1(x), g2(x + k*D(x)); product/difference yields fringes = iso-depth bands that shift when the second grating slides (animated avatar possible). Variation: radial waves from eye landmarks interfering.
- Signals: D, F (wave sources), M.
- Route: single fragment shader, real-time. Effort S. Novelty 4. Reads@40: 4 if grating period >= 4px.
- Refs: [?] general moiré/phase-modulated grating art; no specific portrait source verified.

### 13. Cymatics / Chladni-nodal portrait
- Looks like: sand-on-plate nodal lines; face rendered as superposition of eigenmodes sin(n pi x)sin(m pi y) +/- swap; contours of the sum are the lines.
- Pipeline: least-squares fit of target L (or D) to a set of Chladni modes (k up to ~40x40), render the zero-set of the fit plus noise; or particle drift to nodal lines.
- Signals: L or D, M.
- Route: fit offline or in a Worker (small linear solve); render shader. Effort M. Novelty 5 (no verified "photo-to-Chladni" prior art: search found none). Reads@40: 2 (modes lose likeness; may become abstract bust). Risky.
- Refs: Chladni as generative texture https://diglib.eg.org/bitstream/handle/10.2312/cgvc20221172/055-063.pdf [V]. Photo-fit approach unverified/novel.

### 14. Epicycle / Fourier single-contour portrait
- Looks like: the silhouette or a one-line edge drawing traced by nested rotating circles; can render the circles as a motif.
- Pipeline: extract contour (mask boundary or longest XDoG edge chain) -> complex DFT -> keep top K terms -> draw epicycles + trail. Static avatar: draw the circles (spirograph rosette) with path highlighted.
- Signals: M, E, (F for inner features).
- Route: JS, trivial. Effort S. Novelty 3 (known meme-ish "Fourier drawing"; fresh as a static rosette). Reads@40: 3.
- Ref: [K] 3Blue1Brown/Coding Train Fourier drawings; not re-verified.

### 15. SDF offset rings + noise warp ("echo silhouette")
- Looks like: concentric contour rings radiating from the silhouette, phase warped by curl-noise and compressed near face features; sunset-banded colours. Strong silhouette.
- Pipeline: distance transform of M -> d' = d + A*noise(N-aligned) + B*D -> fract(d'*freq) bands -> palette.
- Signals: M, D, N.
- Route: JFA / EDT in shader, real-time. Effort S. Novelty 3 (listed; add D and N warp for novelty). Reads@40: 5.

### 16. Contour lines (topographic) with normal-driven line breaks and weight
- Looks like: iso-depth contour map of the face, thin on flat regions, thick where steep (slope = |grad D|); index contours bolded every Nth.
- Signals: D, N (slope), M.
- Route: marching squares in JS/canvas or shader fract(D*n)/fwidth. Effort S. Novelty 2-3. Reads@40: 3.
- Ref: topojoy https://github.com/flxn/topojoy [V]. Tweak: colour contours by hillshade (N dot L) = cartographic relief portrait.

### 17. Lichtenberg / DLA growth in the mask
- Looks like: electric fractal tendrils branching from the shoulders and crawling up the face; glowing blue-white on black, or amber in sunset tone.
- Pipeline: DLA/dielectric-breakdown with potential field biased by L (sticking probability higher in highlights) or D; render with distance-from-root brightness.
- Signals: M, L/D.
- Route: offline Python or Worker with k-d acceleration; real-time unlikely beyond ~50k particles; a "dielectric breakdown" Laplace-solve on a grid is shaderable. Effort M-L. Novelty 4. Reads@40: 4 (strong bright branching on dark).
- Refs: [K] Paul Bourke DLA pages and Inconvergent DLA-adjacent work; unverified this session.

### 18. Circle packing with image-driven radii (and per-circle colour)
- Looks like: pointillist bubble portrait; big circles in flat regions, tiny at edges and eyes.
- Pipeline: radius = f(E, D-gradient, F proximity); Poisson/greedy pack; colour from source; optional ring/hatch inside bubbles.
- Signals: E, L, M, F.
- Route: JS + spatial hash, real-time-ish for ~5k circles. Effort S. Novelty 2. Reads@40: 4 (big circles) .
- Refs: https://sighack.com/post/simple-stippling-via-circle-packing [V], https://gorillasun.de/blog/a-simple-solution-for-shape-packing-in-2d [V], unequal-disk stippling paper https://link.springer.com/doi/10.1007/s41095-015-0003-7 [V].

### 19. Heightfield raymarch / SDF relief with relit surface
- Looks like: the face as a physical bas-relief in clay/gold; raking sunset light, soft shadows, AO; or terrain-like.
- Pipeline: D as heightfield, march in a shader (cone/relaxed steps), light from a *sun direction taken from the original photo*, add AO and shadow; material = ramp or matcap.
- Signals: D, N, M, L (to estimate light).
- Route: fragment shader, real-time. Effort M. Novelty 3. Reads@40: 4. Overlaps with the 3D researcher; listed here as 2D render node.

### 20. Pixel/segment sorting along flow
- Looks like: melted, streaking face where bright pixels smear along N-flow; glitch-fluid.
- Pipeline: sort runs along streamlines of the direction field, keyed on L, thresholded by D band, mask preserved.
- Signals: N/E, L, D, M. Route: compute shader or Worker (sort per streamline). Effort M. Novelty 3. Reads@40: 3.
- Ref: [K] Kim Asendorf pixel-sorting; listed already by user.

### 21. Hyperbolic / conformal warp of the face
- Looks like: Escher-like Poincare-disk portrait, face mapped into a disc with tiled copies shrinking to the rim: naturally circular, ideal for the avatar.
- Pipeline: map polar coords by Moebius / hyperbolic tiling fold ({p,q}), sample the portrait; mask keeps central subject uncopied, copies in the rim.
- Signals: M (centre copy only), F (center the map on the nose bridge).
- Route: fragment shader, real-time (domain folding is cheap). Effort M. Novelty 5 for portraits. Reads@40: 3-4 (central face intact, rim pattern as decoration).
- Refs: [K] Shadertoy hyperbolic tiling shaders (Knighty / Jos Leys); not verified this session. Treat as [?] for specific URLs.

### 22. Halftone with orientation and size driven by two signals (the upgrade of the listed halftone)
- Looks like: variable-dot halftone where dot grid rotates to follow N-flow and dot size = tone; colour separations offset.
- Route: shader. Effort S-M. Novelty 3. Reads@40: 4 with large dots.

---

## Combo recipes (multi-signal)

1. **"Engraver"** - N sets stroke direction, L sets spacing, D sets stroke width/occlusion, M sets boundary and background fill. Output: Hertzmann-style engraving that bends around the cheekbones, with nearer features (nose) drawn heavier. Thick mode for 40px. Route: streamlines in Worker + canvas. (Card 6.)
2. **"Relief Rivers"** - D for ridgeline displacement, N (hillshade, N dot sun) for line brightness, L for hue, M for clipping. Lines lit on the sun-facing side of each wave, dark on the lee: gives a lit 3D feel from lines only. Shader or canvas. (Card 3 plus 16.)
3. **"Living Silhouette"** - M distance field = growth boundary for physarum / DLA, L = food/stick probability, D = deposit brightness, F = hub seeds at eyes. Trails self-organise into the face and stop at the silhouette. (Cards 5, 17.)
4. **"Directional Turing"** - Reaction-diffusion with f,k from L, diffusion tensor aligned to N flow (anisotropic stripes following form), seeding from M. Cheeks = spots, jaw = stripes along jawline. Shader. (Card 8.)
5. **"Moiré Mask"** - grating phase shift = k*D, grating orientation = angle of N flow, grating frequency = f(L), M selects between grating and a flat sunset gradient. Contours emerge as fringe. Shader. (Card 12.)
6. **"Stained Brush"** - Voronoi cells (weighted by E, cell size by D) filled by anisotropic-Kuwahara colour (tensor from N); black lead along XDoG edges; M separates a flat background. Painterly yet bold. Shader pipeline. (Cards 1, 2, 11.)
7. **"Tour of the Face"** - weights = L * (0.5 + D edges) * F importance; one TSP line; line thickness by D (nearer = thicker) and colour gradient along the path index (sunset ramp from start to end). Worker JS. (Card 4.)
8. **"Hyperbolic Halo"** - centre face untouched via M, rim filled with hyperbolic tiling of the *depth-contoured* version of the same photo (two renders of one signal set composited). Shader. (Cards 21, 16.)
9. **"Thread Sculpture"** - String art where chord importance = L, chord endpoints weighted to match N-flow direction (strings prefer to run along stroke direction), eyes upweighted by F. Worker. (Card 9.)

---

## Feasibility summary

| Real-time shader (interactive) | Worker/JS in-browser (seconds) | Offline Python or heavy |
|---|---|---|
| Kuwahara, XDoG, LIC, moiré, SDF rings, contours, hyperbolic, heightfield march, Voronoi/JFA, Gray-Scott, physarum (WebGL2/WebGPU compute) | TSP tour, string art, flow-field hatching, circle packing, differential growth (to ~20k nodes), Fourier epicycles, Chladni fit | Large DLA/Lichtenberg, high-res plotter-grade hatching, linkern TSP at 50k+ points |

Interactive-speed caveat: compute shaders (physarum with millions of agents) need WebGPU; WebGL2 fallback works at roughly 100-500k agents via texture-based agents [V: Klein WebGL2 write-up].

---

## Top 5 picks for a focused first version

Criteria: reads at 40px, novelty, shaderable for the app, and good use of >=2 signals.

1. **Relief Rivers (depth ridgelines lit by normals, sunset-ramp colours, circle-clipped)**. Effort S, instantly graphic, a face-as-mountain-range with hillshade is recognisable at thumbnail size if limited to ~30 thick lines. Uses D + N + L + M. Canvas/shader, trivial to port.
2. **XDoG ink + Kuwahara + mask flat background ("Stained Brush" lite)**. Highest guaranteed 40px legibility, cheap, real-time, composes from standard nodes. A safe baseline avatar and a good "default pipeline" for the app.
3. **Living Silhouette (physarum seeded by luminance, bounded by mask)**. Novel, luminous, warm-sunset-friendly, and the mask boundary gives the strong silhouette. Needs WebGPU/WebGL2 compute but a well-trodden path.
4. **Hyperbolic Halo (Poincare-disc tiling around an intact face)**. Natively circular, highest novelty for portraits, one cheap shader; verify it reads (keep the central face large). Risk: needs design work on the seam.
5. **String-art portrait (greedy chords, circle pins)**. Perfectly matched to the circular crop, striking at large size, quirky and shareable; use thick/sparse mode for 40px. Worker-compute, offline-quality results in seconds.

Honourable mentions: Directional Turing (R-D with N-aligned anisotropy), DLA Lichtenberg on dark (very bold at 40px but heavier compute), Single-line TSP tour (great at full size, weak at 40px).

## Caveats
- No verified named gallery pieces for depth-driven portraits (search returned methods, not artworks). Artist attributions marked [K] should be checked before crediting in the repo.
- Hyperbolic tiling and Chladni-photo approaches are the least-verified and carry the highest design risk.
- Not tested visually: all "reads@40" ratings are judgement, not experiments; recommend rendering each top-5 candidate at 40px early.
