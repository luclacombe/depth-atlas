// 2D FFT in float64 with numpy.fft semantics (engine.md 4.2): radix-2, rows then columns, forward unscaled,
// inverse scaled by 1 / n^2, bins in fftfreq order (0, 1, ..., n/2 - 1, -n/2, ..., -1).

interface Plan {
  cos: Float64Array; // cos(2 pi k / n), k < n / 2
  sin: Float64Array;
  rev: Uint32Array; // bit-reversal permutation
}

const plans = new Map<number, Plan>();

function plan(n: number): Plan {
  let p = plans.get(n);
  if (p) return p;
  if (n < 1 || (n & (n - 1)) !== 0) throw new Error(`fft: size ${n} is not a power of two`);
  const cos = new Float64Array(n >> 1);
  const sin = new Float64Array(n >> 1);
  for (let k = 0; k < n >> 1; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / n);
    sin[k] = Math.sin((2 * Math.PI * k) / n);
  }
  const rev = new Uint32Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    rev[i] = j;
  }
  p = { cos, sin, rev };
  plans.set(n, p);
  return p;
}

/** In-place 1D DFT of length n (iterative Cooley-Tukey, decimation in time). inverse: e^{+i...}, unscaled. */
export function fft1(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  const { cos, sin, rev } = plan(n);
  for (let i = 1; i < n; i++) {
    const j = rev[i];
    if (i < j) {
      let t = re[i];
      re[i] = re[j];
      re[j] = t;
      t = im[i];
      im[i] = im[j];
      im[j] = t;
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let k = 0; k < half; k++) {
      const wr = cos[k * step];
      const wi = sign * sin[k * step];
      for (let a = k; a < n; a += len) {
        const b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }
}

/**
 * The same butterflies as fft1 down every column at once: each butterfly combines two whole rows, so memory is
 * read in row order instead of with a stride of n.
 */
function fftColumns(re: Float64Array, im: Float64Array, n: number, inverse: boolean): void {
  const { cos, sin, rev } = plan(n);
  const tmp = new Float64Array(n);
  const swapRows = (a: Float64Array, i: number, j: number) => {
    tmp.set(a.subarray(i * n, i * n + n));
    a.copyWithin(i * n, j * n, j * n + n);
    a.set(tmp, j * n);
  };
  for (let i = 1; i < n; i++) {
    if (i < rev[i]) {
      swapRows(re, i, rev[i]);
      swapRows(im, i, rev[i]);
    }
  }
  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let k = 0; k < half; k++) {
      const wr = cos[k * step];
      const wi = sign * sin[k * step];
      for (let a = k; a < n; a += len) {
        const ra = a * n;
        const rb = (a + half) * n;
        for (let x = 0; x < n; x++) {
          const br = re[rb + x];
          const bi = im[rb + x];
          const xr = br * wr - bi * wi;
          const xi = br * wi + bi * wr;
          re[rb + x] = re[ra + x] - xr;
          im[rb + x] = im[ra + x] - xi;
          re[ra + x] += xr;
          im[ra + x] += xi;
        }
      }
    }
  }
}

/** In-place 2D DFT of an n x n complex image (row-major): numpy.fft.fft2, or ifft2 with inverse. */
export function fft2(re: Float64Array, im: Float64Array, n: number, inverse = false): void {
  for (let y = 0; y < n; y++) fft1(re.subarray(y * n, y * n + n), im.subarray(y * n, y * n + n), inverse);
  fftColumns(re, im, n, inverse);
  if (inverse) {
    const s = 1 / (n * n);
    for (let i = 0; i < n * n; i++) {
      re[i] *= s;
      im[i] *= s;
    }
  }
}
