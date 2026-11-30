# M5 derive spike

Question: can the CPU steps of the new looks (Fourier fields, the relief field with CLAHE, DINO features reduced
to colours) run in the existing derive worker in plain JS, or do they need WebGPU compute?

Run: `node bench.mjs` (no dependencies). Synthetic data at 1024 x 1024: only operation counts matter for timing.

## Results

Apple M3 (8 cores, 16 GB), Node 24.13.1 (V8, the JS engine of Chrome's workers), 2026-11-30, median of 3 after a
warm-up run.

| Step | ms |
|---|---|
| Percentile of 1 M values, full sort (how v0 `derive.ts` does it) | 67 |
| Percentile of 1 M values, selection (quickselect + minimum of the upper part, same value as the sort) | 5 |
| Fourier field group: 3 forward + 7 inverse 2D FFTs, 3 Gaussian blurs, 6 percentiles | 571 |
| Relief field: Frankot-Chellappa (2 forward + 1 inverse FFT), blur sigma 10, 16-bit CLAHE | 227 |
| of which 16-bit CLAHE (8 x 8 tiles, 65536 bins; timing version, not an exact cv2 port) | 79 |
| DINO reduction: covariance (1369 x 384), symmetric eigen 384 x 384, 6 x (bicubic 37 to 1024, guided filter r 8, 2 percentiles), 1 blur | 712 |
| of which covariance | 138 |
| of which symmetric eigen (Householder + QL, `tred2` / `tql2`; residual 8e-16) | 344 |

## What it decides

- All three groups fit in the derive worker in plain JS, under 1 s each on this machine. No WebGPU compute, no
  WGSL, no second code path. Spec: [docs/spec/engine.md](../../docs/spec/engine.md) section 4.
- The spec later simplified the relief field (no Frankot-Chellappa: with normals derived from depth the integral is the depth again), so it costs less than the 227 ms timed here.
- New percentile code uses selection, not a full sort (13x faster at 1 M values, identical result).
- The eigen solver is a full symmetric decomposition (deterministic, matches LAPACK closely), not an iterative top-k
  method whose result depends on convergence: the DINO colours flip or rotate if components 3 to 5 come out
  differently, and parity needs the same components as numpy.

## Not measured

- Chrome itself (only V8 in Node; the same engine, but not the same process), phones, and Safari's JavaScriptCore.
  The build units re-measure in the browser and record the numbers in `app/src/render/README.md`.
- Exactness of the CLAHE here: it is a timing stand-in. The exact port of OpenCV's 16-bit CLAHE is a build task
  with test vectors from cv2.
