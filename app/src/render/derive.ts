// Derive step (docs/spec/effects.md §1): RawSignals -> float fields at N x N. Pure functions, run in a worker.
//
// Port of explore/appref/derive.py. It follows numpy/scipy's dtypes and arithmetic order (float32 vs float64
// intermediates, scipy's symmetric correlate1d sum order, numpy's percentile and gradient) so fields agree with the
// reference to float32 rounding; unit tests compare against vectors exported from appref.
import { percentile, percentileSorted } from '@/core/numeric';
import type { RawSignals } from '@/core/signals';

export type F32 = Float32Array;
export type Arr = Float32Array | Float64Array;

/** Below this, a std or range counts as zero and the division returns 0 (float32 blurs leave ulp-level noise). */
export const TINY = 1e-6;
export const NORMAL_K = 500;
/** Subject / background fallbacks apply below 1% of pixels. */
export const MIN_FRACTION = 0.01;
const LUM_W = [Math.fround(0.299), Math.fround(0.587), Math.fround(0.114)];

export interface Fields {
  size: number;
  depth: F32;
  eq: F32;
  m15: F32;
  m08: F32;
  detail: F32;
  eqBg: F32;
  detBg: F32;
  lumBg: F32;
  nx: F32;
  ny: F32;
  nz: F32;
  /** The mask the effects use: RawSignals.mask, or all ones on the subject fallback. */
  mask: F32;
  /** T3 (engine.md §4.1): luminance stretched over the whole image (lab bayer_hd), and ds. */
  lumN: F32;
  ds: F32;
  /** Not uploaded; the field groups read it (render/fields/types.ts GroupFields). */
  lum: F32;
  subjectFallback: boolean;
  backgroundFallback: boolean;
}

// ---------------- blur (scipy.ndimage.gaussian_filter defaults) ----------------

/** scipy's _gaussian_kernel1d: radius int(4s + 0.5), weights exp(-x^2 / 2s^2) normalised. Returns w[0..r]. */
export function gaussianKernel(sigma: number): Float64Array {
  const r = Math.trunc(4 * sigma + 0.5);
  const s2 = sigma * sigma;
  const full = new Float64Array(2 * r + 1);
  let sum = 0;
  for (let i = 0; i < full.length; i++) {
    const x = i - r;
    full[i] = Math.exp((-0.5 / s2) * (x * x));
    sum += full[i];
  }
  const half = new Float64Array(r + 1);
  for (let j = 0; j <= r; j++) half[j] = full[r + j] / sum;
  return half;
}

/** scipy 'reflect' mode (d c b a | a b c d | d c b a), any distance. */
export function reflect(i: number, n: number): number {
  const p = 2 * n;
  i %= p;
  if (i < 0) i += p;
  return i < n ? i : p - 1 - i;
}

/**
 * Gaussian blur of an n x n image, sigma s px, reflect borders: scipy.ndimage.gaussian_filter. Axis 0 (columns)
 * first, then axis 1; each pass sums in double in scipy's symmetric order and stores in the input's dtype (so a
 * Float32Array input is rounded to float32 between the passes, like scipy on float32 data).
 */
export function blur<T extends Arr>(a: T, n: number, s: number): T {
  const w = gaussianKernel(s);
  const r = w.length - 1;
  const Ctor = a.constructor as { new (len: number): T };
  // pass 1: along axis 0 (vertical)
  const tmp = new Ctor(n * n);
  const acc = new Float64Array(n);
  for (let y = 0; y < n; y++) {
    const row = y * n;
    for (let x = 0; x < n; x++) acc[x] = a[row + x] * w[0];
    for (let j = r; j >= 1; j--) {
      const ra = reflect(y - j, n) * n;
      const rb = reflect(y + j, n) * n;
      const wj = w[j];
      for (let x = 0; x < n; x++) acc[x] += (a[ra + x] + a[rb + x]) * wj;
    }
    for (let x = 0; x < n; x++) tmp[row + x] = acc[x];
  }
  // pass 2: along axis 1 (horizontal), on a reflect-padded line
  const out = new Ctor(n * n);
  const line = new Float64Array(n + 2 * r);
  for (let y = 0; y < n; y++) {
    const row = y * n;
    for (let i = 0; i < n + 2 * r; i++) line[i] = tmp[row + reflect(i - r, n)];
    for (let x = 0; x < n; x++) {
      const c = x + r;
      let v = line[c] * w[0];
      for (let j = r; j >= 1; j--) v += (line[c - j] + line[c + j]) * w[j];
      out[row + x] = v;
    }
  }
  return out;
}

// ---------------- statistics ----------------

/** Values of `a` where `sel` is true, as Float64Array (exact for float32 input). */
function select(a: ArrayLike<number>, sel: Uint8Array): Float64Array {
  let k = 0;
  for (let i = 0; i < sel.length; i++) k += sel[i];
  const out = new Float64Array(k);
  for (let i = 0, j = 0; i < sel.length; i++) if (sel[i]) out[j++] = a[i];
  return out;
}

/** Population std (ddof 0), two-pass in double. */
export function std(values: Float64Array): number {
  const n = values.length;
  if (n === 0) return 0;
  let m = 0;
  for (let i = 0; i < n; i++) m += values[i];
  m /= n;
  let v = 0;
  for (let i = 0; i < n; i++) {
    const d = values[i] - m;
    v += d * d;
  }
  return Math.sqrt(v / n);
}

/** searchsorted-left of v in ascending `sorted`: the number of elements < v. */
export function searchLeft(sorted: Float64Array, v: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** rank(values; ref) = searchsorted-left in sorted ref, / len(ref). */
export function rank(values: ArrayLike<number>, ref: Float64Array): Float64Array {
  const srt = ref.slice().sort();
  const out = new Float64Array(values.length);
  const n = srt.length;
  for (let i = 0; i < values.length; i++) out[i] = searchLeft(srt, values[i]) / n;
  return out;
}

/** numpy.gradient of an n x n image (central differences, one-sided at the borders): [d/dy (axis 0), d/dx]. */
export function gradient(g: ArrayLike<number>, n: number): [Float64Array, Float64Array] {
  const gy = new Float64Array(n * n);
  const gx = new Float64Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      gy[i] = y === 0 ? g[i + n] - g[i] : y === n - 1 ? g[i] - g[i - n] : (g[i + n] - g[i - n]) / 2;
      gx[i] = x === 0 ? g[i + 1] - g[i] : x === n - 1 ? g[i] - g[i - 1] : (g[i + 1] - g[i - 1]) / 2;
    }
  }
  return [gy, gx];
}

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

// ---------------- fields ----------------

/** Normals from ds: n = normalize(-k dx, -k dy, 1) of blur(ds, 1.5); y-down. */
export function normalsFromDs(ds: Float64Array, n: number, k = NORMAL_K): [F32, F32, F32] {
  const [gy, gx] = gradient(blur(ds, n, 1.5), n);
  const nx = new Float32Array(n * n);
  const ny = new Float32Array(n * n);
  const nz = new Float32Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const a = -k * gx[i];
    const b = -k * gy[i];
    const len = Math.sqrt(a * a + b * b + 1);
    nx[i] = a / len;
    ny[i] = b / len;
    nz[i] = 1 / len;
  }
  return [nx, ny, nz];
}

/**
 * [browser] detail: subject-only high-pass (appref detail_masked). w = mask > 0.5;
 * h = w ? depth - blur(depth*w, 10) / blur(w, 10) : 0; h /= std(h[blur(mask, 6) > 0.99]) (or over w if that
 * interior is under 0.5% of pixels); detail = clamp(blur(h, 1.5), -2.5, 2.5).
 */
export function detailMasked(depth: F32, mask: F32, n: number): F32 {
  const N2 = n * n;
  const w = new Float32Array(N2);
  const dw = new Float32Array(N2);
  for (let i = 0; i < N2; i++) {
    w[i] = mask[i] > 0.5 ? 1 : 0;
    dw[i] = depth[i] * w[i];
  }
  const num = blur(dw, n, 10);
  const den = blur(w, n, 10);
  const h = new Float32Array(N2);
  for (let i = 0; i < N2; i++) {
    if (w[i] > 0) h[i] = depth[i] - Math.fround(num[i] / Math.max(den[i], 1e-6));
  }
  const inner = blur(mask, n, 6);
  const selInner = new Uint8Array(N2);
  let innerCount = 0;
  for (let i = 0; i < N2; i++) {
    if (inner[i] > 0.99) {
      selInner[i] = 1;
      innerCount++;
    }
  }
  let sel = selInner;
  if (!(innerCount > 0.005 * N2)) {
    sel = new Uint8Array(N2);
    for (let i = 0; i < N2; i++) sel[i] = w[i] > 0 ? 1 : 0;
  }
  const values = select(h, sel);
  if (values.length > 0) {
    const sd = Math.fround(std(values));
    for (let i = 0; i < N2; i++) h[i] = Math.abs(sd) < TINY ? 0 : h[i] / sd;
  }
  const b = blur(h, n, 1.5);
  for (let i = 0; i < N2; i++) b[i] = clamp(b[i], -2.5, 2.5);
  return b;
}

/**
 * T3's lumN = clamp((lum - pct(lum, 2)) / (max(lum) - min(lum) + 1e-6)) over the whole image: the lab's bayer_hd
 * (its + 1e-6, as the spec gives it). In float64 like appref's lum_n_field, so the selection percentile of
 * core/numeric matches numpy to the last bit (the lab's float32 differs by float32 rounding only).
 */
export function lumNorm(lum: F32): F32 {
  const p2 = percentile(lum, 2);
  let mn = Infinity;
  let mx = -Infinity;
  for (const v of lum) {
    if (v < mn) mn = v;
    if (v > mx) mx = v;
  }
  const den = mx - mn + 1e-6;
  return lum.map((v) => clamp((v - p2) / den, 0, 1));
}

/** Derive every field from RawSignals (image RGBA8, depth and mask 0..1 at size x size). */
export function derive(raw: Pick<RawSignals, 'size' | 'image' | 'depth' | 'mask'>): Fields {
  const n = raw.size;
  const N2 = n * n;
  const depth = Float32Array.from(raw.depth);
  const mask = Float32Array.from(raw.mask);

  // lum = image . (0.299, 0.587, 0.114), image as float32 0..1
  const lum = new Float32Array(N2);
  for (let i = 0; i < N2; i++) {
    const r = Math.fround(raw.image[4 * i] / 255);
    const g = Math.fround(raw.image[4 * i + 1] / 255);
    const b = Math.fround(raw.image[4 * i + 2] / 255);
    lum[i] = Math.fround(
      Math.fround(Math.fround(r * LUM_W[0]) + Math.fround(g * LUM_W[1])) + Math.fround(b * LUM_W[2]),
    );
  }

  // subject set M = mask > 0.5; under 1% -> the whole frame is the subject (and mask = 1 for the subject fields)
  let M = new Uint8Array(N2);
  let mCount = 0;
  for (let i = 0; i < N2; i++) {
    if (mask[i] > 0.5) {
      M[i] = 1;
      mCount++;
    }
  }
  const subjectFallback = mCount < MIN_FRACTION * N2;
  let smask = mask;
  if (subjectFallback) {
    M = new Uint8Array(N2).fill(1);
    smask = new Float32Array(N2).fill(1);
  }

  // ds = clamp((depth - p2) / (p99.8 - p2)) over the subject (float64, like numpy with float64 percentiles)
  const dM = select(depth, M).sort();
  const lo = percentileSorted(dM, 2, true);
  const hi = percentileSorted(dM, 99.8, true);
  const span = hi - lo;
  const ds = new Float64Array(N2);
  for (let i = 0; i < N2; i++) ds[i] = Math.abs(span) < TINY ? 0 : clamp((depth[i] - lo) / span, 0, 1);

  // eq = clamp(0.7 * rank(ds; ds[M]) + 0.3 * ds)
  const rk = rank(ds, select(ds, M));
  const eq = new Float32Array(N2);
  for (let i = 0; i < N2; i++) eq[i] = clamp(0.7 * rk[i] + 0.3 * ds[i], 0, 1);

  const detail = detailMasked(depth, smask, n);
  const [nx, ny, nz] = normalsFromDs(ds, n);
  const m15 = blur(smask, n, 1.5);
  const m08 = blur(smask, n, 0.8);

  // background fields over bg = mask < 0.5 (the real mask); under 1% -> eqBg = detBg = 0, lumBg = 0.5
  const bg = new Uint8Array(N2);
  let bgCount = 0;
  for (let i = 0; i < N2; i++) {
    if (mask[i] < 0.5) {
      bg[i] = 1;
      bgCount++;
    }
  }
  const backgroundFallback = bgCount < MIN_FRACTION * N2;
  const eqBg = new Float32Array(N2);
  const detBg = new Float32Array(N2);
  const lumBg = new Float32Array(N2);
  if (backgroundFallback) {
    lumBg.fill(0.5);
  } else {
    const d12 = blur(depth, n, 1.2);
    eqBg.set(rank(d12, select(d12, bg)));

    const b8 = blur(depth, n, 8);
    const hp = new Float32Array(N2);
    for (let i = 0; i < N2; i++) hp[i] = depth[i] - b8[i];
    const h = blur(hp, n, 1.2);
    const sd = Math.fround(std(select(h, bg)));
    for (let i = 0; i < N2; i++) detBg[i] = Math.abs(sd) < TINY ? 0 : clamp(Math.fround(h[i] / sd), -3, 3);

    const l = blur(lum, n, 2.5);
    const lb = select(l, bg).sort();
    const llo = percentileSorted(lb, 1, true);
    const lhi = percentileSorted(lb, 99, true);
    const lspan = lhi - llo;
    for (let i = 0; i < N2; i++) lumBg[i] = Math.abs(lspan) < TINY ? 0 : clamp((l[i] - llo) / lspan, 0, 1);
  }

  return {
    size: n,
    lumN: lumNorm(lum),
    depth,
    eq,
    m15,
    m08,
    detail,
    eqBg,
    detBg,
    lumBg,
    nx,
    ny,
    nz,
    mask: smask,
    ds: Float32Array.from(ds),
    lum,
    subjectFallback,
    backgroundFallback,
  };
}

/** Texture packing (effects.md §1, engine.md §4.1): RGBA32F T0 = (depth, eq, m15, m08), T1 = (detail, eqBg,
 * detBg, lumBg), T2 = (nx, ny, nz, mask); RG32F T3 = (lumN, ds). Row 0 = image top (uploaded unflipped). */
export function packTextures(f: Fields): { t0: F32; t1: F32; t2: F32; t3: F32 } {
  const N2 = f.size * f.size;
  const t0 = new Float32Array(N2 * 4);
  const t1 = new Float32Array(N2 * 4);
  const t2 = new Float32Array(N2 * 4);
  const t3 = new Float32Array(N2 * 2);
  for (let i = 0; i < N2; i++) {
    t3[2 * i] = f.lumN[i];
    t3[2 * i + 1] = f.ds[i];
    const o = 4 * i;
    t0[o] = f.depth[i];
    t0[o + 1] = f.eq[i];
    t0[o + 2] = f.m15[i];
    t0[o + 3] = f.m08[i];
    t1[o] = f.detail[i];
    t1[o + 1] = f.eqBg[i];
    t1[o + 2] = f.detBg[i];
    t1[o + 3] = f.lumBg[i];
    t2[o] = f.nx[i];
    t2[o + 1] = f.ny[i];
    t2[o + 2] = f.nz[i];
    t2[o + 3] = f.mask[i];
  }
  return { t0, t1, t2, t3 };
}
