// Exact port of OpenCV's CLAHE on 16-bit images (imgproc/src/clahe.cpp, engine.md 4.2): one 65536-bin histogram
// per tile, clipped, the excess spread evenly with the remainder on every k-th bin, a cumulative LUT rounded to
// uint16, then bilinear interpolation between the LUTs of the four nearest tile centres. OpenCV computes the LUT
// scale and the interpolation in float32, so those steps go through Math.fround in the same order.

const BINS = 65536;

/** cvRound on a non-negative float: round half to even (lrint), then saturate to uint16. */
function roundU16(v: number): number {
  let r = Math.round(v);
  if (r - v === 0.5 && r % 2 !== 0) r -= 1;
  return r > 65535 ? 65535 : r;
}

/** One uint16 LUT per tile, tile-major: lut[(ty * tiles + tx) * 65536 + value]. */
function tileLuts(src: Uint16Array, n: number, tiles: number, clip: number): Uint16Array {
  const ts = n / tiles;
  const area = ts * ts;
  const lutScale = Math.fround((BINS - 1) / area);
  // clipLimit is relative to the mean bin height (area / bins), so at 16 bits it is tiny: 1 for clip 2.5 at 1024
  const limit = clip > 0 ? Math.max(Math.trunc((clip * area) / BINS), 1) : 0;
  const luts = new Uint16Array(tiles * tiles * BINS);
  const hist = new Int32Array(BINS);
  for (let ty = 0; ty < tiles; ty++) {
    for (let tx = 0; tx < tiles; tx++) {
      hist.fill(0);
      for (let y = ty * ts; y < (ty + 1) * ts; y++) {
        const row = y * n;
        for (let x = tx * ts; x < (tx + 1) * ts; x++) hist[src[row + x]]++;
      }
      if (limit > 0) {
        let clipped = 0;
        for (let i = 0; i < BINS; i++) {
          if (hist[i] > limit) {
            clipped += hist[i] - limit;
            hist[i] = limit;
          }
        }
        const batch = Math.trunc(clipped / BINS);
        let residual = clipped - batch * BINS;
        for (let i = 0; i < BINS; i++) hist[i] += batch;
        if (residual > 0) {
          const step = Math.max(Math.trunc(BINS / residual), 1);
          for (let i = 0; i < BINS && residual > 0; i += step, residual--) hist[i]++;
        }
      }
      const lut = luts.subarray((ty * tiles + tx) * BINS, (ty * tiles + tx + 1) * BINS);
      let sum = 0;
      for (let i = 0; i < BINS; i++) {
        sum += hist[i];
        lut[i] = roundU16(Math.fround(sum * lutScale));
      }
    }
  }
  return luts;
}

/** Tile-centre interpolation along one axis: the lower tile index, the upper one (both clamped) and the weight. */
function axisWeights(n: number, tiles: number) {
  const inv = Math.fround(1 / (n / tiles));
  const lo = new Int32Array(n);
  const hi = new Int32Array(n);
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = Math.fround(Math.fround(i * inv) - 0.5);
    const t1 = Math.floor(t);
    w[i] = Math.fround(t - t1);
    lo[i] = Math.max(t1, 0);
    hi[i] = Math.min(t1 + 1, tiles - 1);
  }
  return { lo, hi, w };
}

/**
 * cv2.createCLAHE(clipLimit = clip, tileGridSize = (tiles, tiles)).apply(src) for an n x n uint16 image.
 * n must be a multiple of tiles (OpenCV pads otherwise; the fields are 1024 with 8 tiles, so that path is not ported).
 */
export function clahe16(src: Uint16Array, n: number, clip: number, tiles = 8): Uint16Array {
  if (n % tiles !== 0) throw new Error(`clahe16: size ${n} is not a multiple of ${tiles} tiles`);
  const luts = tileLuts(src, n, tiles, clip);
  const ax = axisWeights(n, tiles);
  const out = new Uint16Array(n * n);
  for (let y = 0; y < n; y++) {
    const ya = ax.w[y];
    const ya1 = Math.fround(1 - ya);
    const r1 = ax.lo[y] * tiles * BINS;
    const r2 = ax.hi[y] * tiles * BINS;
    for (let x = 0; x < n; x++) {
      const v = src[y * n + x];
      const xa = ax.w[x];
      const xa1 = Math.fround(1 - xa);
      const c1 = ax.lo[x] * BINS + v;
      const c2 = ax.hi[x] * BINS + v;
      const top = Math.fround(Math.fround(luts[r1 + c1] * xa1) + Math.fround(luts[r1 + c2] * xa));
      const bot = Math.fround(Math.fround(luts[r2 + c1] * xa1) + Math.fround(luts[r2 + c2] * xa));
      // top * ya1 + bot * ya as cv2's arm64 build computes it: the compiler fuses the first product into a
      // multiply-add (one rounding). Rounding both products moves about 100 of 1 M pixels by one level. With
      // power-of-two tiles the double sum is exact (top has at most 23 significant bits, ya1 8), so one fround is
      // the fma. (An x86 cv2 build without FMA would round both: vectors come from the arm64 build.)
      out[y * n + x] = roundU16(Math.fround(top * ya1 + Math.fround(bot * ya)));
    }
  }
  return out;
}
