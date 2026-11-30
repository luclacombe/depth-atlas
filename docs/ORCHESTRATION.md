# Build orchestration log

The main session orchestrates; build work runs in separate Claude Code sessions (Opus 5.5, effort high/xhigh). Spec: `docs/spec/`. This file is the resume point for a fresh session.

## Verification policy

Every piece is checked in layers, cheapest first:
1. **Deterministic tests** written by the building session (unit, parity, e2e) and run green before it reports.
2. **Agentic review**: the building session runs a fresh-context reviewer subagent (Opus, high) on its own diff against the spec before reporting.
3. **Orchestrator review**: the main session reads the diff, re-runs the tests, spot-checks claims against the lab code.
4. **User**: only where taste or a device is needed (M0 look sheet, phone test, final look).

## Phases

| Phase | Session | Status | Output |
|---|---|---|---|
| M0a Python app-recipe reference + look sheet | `m0-python` | done, verified (72/72 pytest re-run by main; sheets checked) | `explore/appref/`, `explore/m0_small.py`, `research/M0.md` |
| M0b Browser model spike + public-domain portraits | `m0-spike` | done, verified (ref.py gates re-run by main: PASS) | `spikes/browser-models/`, `tools/portraits/` |
| M0 decision (user judges sheet; 518 vs two-scale; q8 ok?) | main + user | done: user accepted fp32/WASM-fp16 output (2026-11-29) | spec updates |
| M1 walking skeleton | `m1-skeleton` | done, verified (`npm run check` re-run by main: green); publication cleanup running | app/, tools/export_fixtures.py, CI, fixtures |
| M2 effects + UI in parallel | background Opus sub-agents of main (worktrees, PRs); sessions could not start over Remote Control | done: UI (PR #1) and effects (PR #2) merged, deployed | PRs reviewed and merged by main |
| M3 integrate + launch | main + 2 Opus sub-agents (hardening; README) | README (PR #3) and hardening (PR #4) merged; Lighthouse + cold start recorded; cross-browser and phones open | |

## Decisions taken while orchestrating

- 2026-11-29: Default answers to the spec's open questions until the user says otherwise: repo `portrait-lab`, MIT licence, public-domain/CC0 test portraits from Wikimedia Commons. Nothing is pushed or published without asking.
- 2026-11-29: Test portraits in `tools/portraits/` (2 NASA PD-USGov, 1 CC0 with consent). Fine for fixtures/goldens. For promotional use (README demo, start-screen examples) prefer `outdoor-fishmonger.jpg` (CC0 + consent template) or the author's own output; decide at M1/M3.
- No git repo yet, so M0 sessions share the folder and touch disjoint paths (`explore/appref`, `explore/m0_*` vs `spikes/`, `tools/portraits/`).

## M0 findings (2026-11-29)

- Both sessions independently: drop the 1036 pass (no visible gain, 8-10x cost, 1.8-2.9 GB GPU memory). 518 everywhere.
- q8: never, either model (both sessions agree after reconciling; r looks high but effects amplify local error).
- Weights per backend (spike): WebGPU depth **fp32** (fp16 computes in half precision on GPU and makes topo contours wobble), WebGPU MODNet fp16 + NCHW, WASM fp16 for both (CPU upcasts, identical to fp32, half the download). WASM single-threaded on Pages (~3.8 s warm): accept for v0.
- MODNet on WebGPU needs `preferredLayout: 'NCHW'` (ORT-web NHWC conv bug). WebGPU fp16 for both models; warm signals ~0.5 s on M3.
- Depth-derived `detail` as specced does nothing; subject-only high-pass proposed.
- 14 spec changes proposed in `research/M0.md`; to apply after the user's verdict, together with the spike's.
- 2026-11-29: Spec updated with both M0 reports (signals.md weights table, worker-recreate fallback, pins, Pillow-style resamplers, dev-page thresholds; effects.md subject-only detail, F interpolation, roundEven, fract gratings, mask in T2, fallbacks, division threshold, goldens from quantised fields; README decisions). Waiting on the user's look verdict before M1.
- 2026-11-29: User on the precision sheet: WebGPU fp32 / WASM fp16 "looks great"; fp16-GPU/q8 "wacky, cool but not now" -> glitch style added to After v0. Treated as acceptance of the app look; M1 started.
- 2026-11-29: Local git commits are authorised for build sessions (worktrees for M2 need them); no push or remote creation without the user's OK. GitHub: use the personal account `luclacombe`.
- Fixture choice: `a` = plain-lindgren (plain bg), `b` = outdoor-fishmonger (busy, cap). Start-screen examples and README demo from outdoor-fishmonger only (CC0 + consent).
- 2026-11-30: User: create the repo PRIVATE on the personal account (`luclacombe`). Created https://github.com/luclacombe/portrait-lab (private, empty). Main session reviews history for privacy and does the first push itself. Pages: private repos need a paid plan, and a Pages site is public even from a private repo; ask the user before enabling. Phone test needs HTTPS hosting, so it waits on that decision.
- 2026-11-30: User: host on GitHub **public** with a public licence (MIT), but only after a **fresh security and personal-data audit** clears it. Then continue M2 and M3 without waiting. Release gate after M1: (1) fresh Opus auditor subagent over full history + tree (gitleaks is installed at /opt/homebrew/bin/gitleaks), (2) fix findings, (3) add MIT LICENSE, (4) push, flip to public, enable Pages (workflow), (5) deploy + phone test. Commit identity is already the GitHub noreply address.
- 2026-11-30: LICENSE copyright line uses the GitHub handle only: `Copyright (c) 2026 luclacombe`. The author's real name appears nowhere in public files except as the handle (user, 2026-11-30: "as little as possible"). Removed the spec's owner line; the first local commit still contains it, so the history is rewritten (or squashed) before the first push. The audit checks the whole history for personal data.
- 2026-11-30: Fresh pre-publication audit (Opus subagent): no secrets (gitleaks over history clean), no personal images. Blockers: first name in an old commit, personal camera file names, photo descriptions, local paths, missing LICENSE. Fix: relabel to lab1..lab4, scrub, LICENSE, workflow hardening, .gitignore safety net, then squash to one root commit (nothing pushed yet). Deferred to M3: third-party licence notices in the built site, README model/portrait credits.
- 2026-11-30: Published. One squashed root commit 5dba790 (main verified: 1 commit, history grep clean, gitleaks clean, only PD-derived images), pushed, repo flipped PUBLIC (MIT detected by GitHub), Pages enabled (build_type workflow): https://luclacombe.github.io/portrait-lab/. Pre-squash backup bundle deleted.
- M2 process: each session works in its own worktree branch, pushes it and opens a PR; CI runs on the PR; main reviews, merges, pushes. Ownership: effects session = `app/src/effects/`, `app/src/render/`, `tests/parity/`, `explore/appref/` + goldens; UI session = `app/src/ui/`, `tests/e2e/`. Shared files (`core/`, `main.tsx`, `package.json`, CI) = main only; sessions report needed changes instead.
- 2026-11-30: First deploy green (CI success, Deploy success, site 200, CSP meta present). Live smoke run (`app/tests/real/live.mjs`, headless Chrome + WebGPU on the Mac, PD portrait): backend webgpu, cold 12.2 s to preview, export downloaded, hosts = github.io + huggingface.co + us.aws.cdn.hf.co, 0 console errors. Waiting on the user's phone test.
- 2026-11-30: M2 UI (PR #1) reviewed by main: scope only `app/src/ui/`, `tests/e2e/`, ui.md remarks; gitleaks + privacy grep clean; `CI=1 npm run check` green (113 unit, e2e 20 passed + 8 skipped); screenshots at 1280 and 390 px checked (editor, not-yet look, export dialog). Squash-merged. Open from it: tighten `tests/e2e/editor.spec.ts` (drop `DRAWN`, every look draws) on the effects branch before that PR merges; optional `unit` on `Param`; error boundary around `createRenderer`; Lighthouse a11y in M3.
- 2026-11-30: Local test runs collided across worktrees: Playwright's `reuseExistingServer` picked up the effects agent's server on 5174 (other branch's code), then it shut down mid-run (13 bogus failures). Fix: `reuseExistingServer: false`; a busy port now fails loudly (strictPort).
- 2026-11-30: M2 effects (PR #2) reviewed by main: scope as assigned (+ dev pages, meta radial ink, export_fixtures `--goldens`); gitleaks + privacy grep clean. Main merged into the branch, then main tightened `tests/e2e/editor.spec.ts` (no `DRAWN` gate; every preset must draw and change the preview; Shuffle never shows a render problem). `CI=1 npm run check` green (155 unit, 38 Playwright, 0 skipped), pytest 109. All 16 looks captured through the UI on fixture b: match the lab. Squash-merged.
  Agent numbers (M3, Chrome, ANGLE Metal, 1024 px): render median 0.8-1.8 ms, p95 <= 3.2 ms; derive 0.87-0.93 s; cold shader compile ~75 ms/program. Parity tightened to MAE 0.25 / p99 2 / <= 200 px over 8 levels (old limits passed a wrong constant).
  Open for M3 (outside the agents' paths): `when` with several conditions (moiré ink1/ink2/inkMid stay visible with solid ink); `validateValue` snapping to `step`; error boundary around `createRenderer`; optional `unit` on `Param`; `app/fixtures/README.md` mention `--goldens`; Safari/Firefox check; Lighthouse a11y.
- 2026-11-30: M2 live. `tests/real/live.mjs` on the deployed site: webgpu, cold 10.6 s, all four effects draw on the real GPU, export downloads, hosts github.io + HF only, 0 errors. `npm run test:real`: prod flow cold 8.4 s / warm 1.8 s / warm after reload 2.3 s, 0 CSP violations; ?dev=signals WebGPU r 0.9999999989 IoU 0.99997, WASM r 0.9999992, both forced fallbacks recover.
- 2026-11-30: M3 split: hardening agent (Opus high: `when` lists, step snapping, `unit` on Param, error boundary, EXIF test, licence notices) and README agent (Opus medium). README PR #3 reviewed by main (claims vs sources, no dashes/names/paths, media from the CC0 portrait only) and merged. Known: the demo GIF is 24 frames over 14 s (a slideshow, not smooth); regenerate with `tools/readme_media.mjs` if wanted.
- 2026-11-30: M3 hardening (PR #4) reviewed by main: scope `app/` + spec remarks; gitleaks clean; main merged into it, `CI=1 npm run check` green (169 unit, 43 Playwright); start screen footer checked at 390 px; `licences.txt` = 2 models + 51 packages. Own Vite plugin (~110 lines) instead of rollup-plugin-license (that one pulls Rollup 4, lodash, moment into a Rolldown build): accepted. Squash-merged, deployed, licences.txt 200 on Pages.
  Open from it: params ignored only at certain numbers (topo `minor` when `majorEvery` <= 1, `bgInk` when `bgAlpha` 0) stay visible; `when` covers selects only. Fine for v0.
- 2026-11-30: Lighthouse 12.8.2: live start screen (mobile) perf 98 / a11y 100 / BP 100 / SEO 100 (LCP 1.8 s, TBT 100 ms, CLS 0); editor on `?fixture=b` (dev server, final screenshot confirms the editor) a11y 100 desktop and mobile. Cold start at 50 Mbit/s (`THROTTLE_MBIT=50 node tests/real/live.mjs`, DevTools emulation also throttles the worker): 25.3 s to the first look on WebGPU. Downloads measured: 119.5 MB WebGPU set (99.1 + 13.0 + 6.8 ORT + 0.6 app); the old "70 to 115 MB" mixed MB and MiB, now "70 to 120 MB" (app, README, ui.md).
