# Portrait Processing Lab — Plan & Progress

## Goal
1. A striking GitHub avatar made by processing a portrait photo (2D, 3D, noise, splats, multi-step).
2. An open-source web app where anyone uploads a photo and applies these processes.

## Principles
- Start focused: a solid base of signal extractors + a handful of great effects. Grow over time.
- Architecture: nodes. Extract signal (depth, normals, mask, landmarks, edges, splats) -> transform -> render. Effects are composable.
- App target: Vite + React + TS strict + Tailwind/shadcn, in-browser (WebGPU/ONNX, WebGL, three.js), GitHub Pages. Heavy steps optional via user's own fal key.
- Avatar constraints: circular crop, must read at ~40px.

## Available
- Local: Python 3.14, Node 24, Blender (/Applications/Blender.app).
- Keys: fal.ai, OpenRouter.
- Photos: 7 test photos in a local folder (not in git). Python env: explore/ (uv, Python 3.12). Set HF_HUB_DISABLE_XET=1 if HF downloads stall.

## Project folder
Moved to its own project folder (2026-11-27). .gitignore keeps photos/signals/outputs/models out of git.
Run order: uv run extract.py <photos> -> uv run extract2.py signals/* -> uv run effects.py / weird.py / round2.py / round3.py signals/*
3D: uv run fal_run.py <models|all> signals/<stem>   (uv run fal_run.py resume = finish downloads, no new charges)
    blender -b -P blender/render_glb.py -- <glb> <outdir> --frame head --zoom 0.85 --yaws 0,30,-30 --looks tex,clay,matcap,passes
    uv run render_to_signals.py <outdir> y+30 signals_3d/<name>  ->  uv run view_fx.py signals_3d/<name> [...]
    uv run fal_sheet.py (contact sheets out/fal/sheet_<stem>.png)

## Status
- [x] Initial technique brainstorm (2D, 3D, extraction, AI restyle)
- [x] Research round (4 Sonnet agents) -> research/*.md
  - 01-gaussian-splats.md
  - 02-2d-generative.md
  - 03-3d-mesh-blender.md
  - 04-tooling-landscape.md
- [x] Synthesis -> research/SHORTLIST.md (base toolkit + 5 effects) -- awaiting user approval
- [x] Python signal extraction on all 7 test photos (local folder, not in git)
- [x] Exploration round 1: 23 effects x 7 photos -> explore/out (see SHORTLIST.md)
- [x] User picked favourites -> round 2: HD signals, clay+, weird+ (explore/out/r2, see SHORTLIST.md)
- [x] Round 2 feedback -> round 3 (explore/out/r3): moire separation+detail, bright topo, clean Fourier, DINO colour+detail, normal variants
- [x] Round 3 feedback; side explorations: topo variants, thin bands, GitHub-dark picks
- [x] Muted bands variants a-g (bands_muted.py -> out/bands_muted/)
- [x] Finalists (finalists/, sheet.png): 01 bands muted a_canvas_brick_lines (was butter_brick_b, archived), 02 moire sunset, 03 moire gh_mono (all lab1, round-4 signals)
- [x] Moire round 4 (explore/out/moire4)
- [~] Splats: DIY pipeline (explore/splats, Sonnet agent, resumed after network drop)
- [x] fal 3D round, user rejected all 3D looks (explore/fal_run.py): idol, sam3d, moge3, trellis2 on lab1+lab2; relief, hunyuan on lab1 (~$2.1)
- [x] Blender headless renders (explore/blender/render_glb.py) + render->signals adapter (render_to_signals.py)
      + finalist looks on new viewpoints (view_fx.py -> out/views/)
- [x] Moire round 5 (PATINA versions rejected by user): fal 2D maps (PATINA/Iris-Z/Marigold V2, ~$0.25) as moire detail; winner PATINA normals kd 0.5
      (fal_signals.py -> signals_fal/, moire_fal.py + moire_fal_zoom.py comparisons, moire5.py -> out/moire5/)
- [x] Bands + PATINA, user rejected PATINA versions (bands_patina.py -> out/bands_patina/): band field = eq*n + kd*PATINA relief detail; kd 0.3/0.6/1.0, form 0.3
- [x] fal catalog survey -> research/05-fal-models.md (next to try: patina, iris-z, marigold-v2, h3 camera orbit, vggt)
- [x] Final avatar pick: moire sunset (finalist 2); applied to all photos (winner.py -> out/winner/)
- [ ] App v0 (start with moire sunset as the first effect)
  - Spec: `docs/spec/` (README overview + foundation, signals, effects, ui). Reviewed by Opus (2026-11-28) and a Fable principal-engineer pass (2026-11-29); both rounds applied. Fable round: walking skeleton before parallel work, M0 also tests MODNet/518-only/q8 + a browser spike, RGBA32F + texelFetch, per-effect supersampling, always render at 1024, `Param.when`, cut MediaPipe/CLAHE looks/light theme/localStorage/Lighthouse CI.
  - [ ] M0 de-risk: `explore/m0_small.py` sheet (Large+BiRefNet+Marigold vs Small+MODNet+depth detail, 518-only, q8) + half-day browser spike (laptop + phone)
  - [ ] M1 walking skeleton: upload -> crop -> depth+mask -> moiré sunset -> export, deployed on Pages; then contracts in core/, effects/meta.ts, 2 fixtures + goldens, CI
  - [ ] M2 parallel: effects session + UI session in worktrees; main session hardens signals
  - [ ] M3 integrate, perf, README (decisions + M0 sheet), launch
  - Open: repo name + public + MIT? public-domain test portraits?
- [ ] Vite playground rendering the 5 effects + contact sheet (full size + 40px circle)
- [ ] Web app v0
