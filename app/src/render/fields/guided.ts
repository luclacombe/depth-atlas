// Box filter and guided filter for the DINO field group (docs/spec/engine.md §4.2).
//
// boxFilter ports cv2.blur on float32 (OpenCV's box_filter: running sums in double, reflect-101 borders).
// guidedFilter is the lab's `round2.guided` (He et al. 2010), elementwise in float32 as numpy runs it.

const f32 = Math.fround;

/** cv2 BORDER_REFLECT_101 (gfedcb | abcdefgh | gfedcba), any distance. */
function reflect101(i: number, n: number): number {
  if (n === 1) return 0;
  while (i < 0 || i >= n) i = i < 0 ? -i : 2 * n - 2 - i;
  return i;
}

/** cv2.blur(a, (2r + 1, 2r + 1)) on a w x h float32 image: mean over the window, reflect-101 borders. */
export function boxFilter(a: Float32Array, w: number, h: number, r: number): Float32Array {
  const k = 2 * r + 1;
  // Horizontal running sums per padded row (cv2's RowSum, in double): the first window summed, then slid.
  const rowSums = new Float64Array(w * h);
  const line = new Float64Array(w + 2 * r);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) line[x + r] = a[row + x];
    for (let i = 0; i < r; i++) {
      line[i] = a[row + reflect101(i - r, w)];
      line[w + r + i] = a[row + reflect101(w + i, w)];
    }
    let s = 0;
    for (let i = 0; i < k; i++) s += line[i];
    rowSums[row] = s;
    for (let x = 1; x < w; x++) {
      s += line[x + k - 1] - line[x - 1];
      rowSums[row + x] = s;
    }
  }
  // Vertical running sums over the reflected rows (cv2's ColumnSum): SUM holds the last k - 1 rows; each output
  // adds the newest row, scales, then drops the oldest.
  const scale = 1 / (k * k);
  const out = new Float32Array(w * h);
  const SUM = new Float64Array(w);
  const rowAt = (i: number) => reflect101(i - r, h) * w; // padded row i
  for (let i = 0; i < k - 1; i++) {
    const p = rowAt(i);
    for (let x = 0; x < w; x++) SUM[x] += rowSums[p + x];
  }
  for (let y = 0; y < h; y++) {
    const add = rowAt(y + k - 1);
    const drop = rowAt(y);
    for (let x = 0; x < w; x++) {
      const s0 = SUM[x] + rowSums[add + x];
      out[y * w + x] = s0 * scale;
      SUM[x] = s0 - rowSums[drop + x];
    }
  }
  return out;
}

/** The guide's statistics, shared by every channel filtered with it: box(I) and box(I * I) - box(I)^2 + eps. */
export interface Guide {
  I: Float32Array;
  n: number;
  r: number;
  mean: Float32Array;
  /** Local variance of I plus eps: the denominator of a. */
  den: Float32Array;
}

export function makeGuide(I: Float32Array, n: number, r: number, eps: number): Guide {
  const mean = boxFilter(I, n, n, r);
  const sq = new Float32Array(n * n);
  for (let i = 0; i < sq.length; i++) sq[i] = I[i] * I[i];
  const msq = boxFilter(sq, n, n, r);
  const den = new Float32Array(n * n);
  const e = f32(eps);
  for (let i = 0; i < den.length; i++) den[i] = f32(msq[i] - f32(mean[i] * mean[i])) + e;
  return { I, n, r, mean, den };
}

/**
 * Guided filter of p with guide g: per window a linear model p ≈ a I + b fitted by least squares
 * (a = cov(I, p) / (var(I) + eps), b = mean(p) - a mean(I)), then the window-averaged model evaluated at I.
 */
export function guidedFilter(g: Guide, p: Float32Array): Float32Array {
  const { I, n, r, mean: mI } = g;
  const len = n * n;
  const mp = boxFilter(p, n, n, r);
  const ip = new Float32Array(len);
  for (let i = 0; i < len; i++) ip[i] = I[i] * p[i];
  const mIp = boxFilter(ip, n, n, r);
  const a = new Float32Array(len);
  const b = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    a[i] = f32(mIp[i] - f32(mI[i] * mp[i])) / g.den[i];
    b[i] = mp[i] - f32(a[i] * mI[i]);
  }
  const ma = boxFilter(a, n, n, r);
  const mb = boxFilter(b, n, n, r);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i++) out[i] = f32(ma[i] * I[i]) + mb[i];
  return out;
}
