// Field group `fourier` (engine.md 4.2): phase-only reconstructions, the amplitude / phase swap and three
// band-passes, from the lab's round2.py, plus the spectrum the field view shows (engine.md 4.4). Port of
// explore/appref/fourier.py; spectra are float64.
//
// Exactness rules shared with the reference:
// - A channel's spectrum is fft2(channel) with the DC bin set to exactly 0: the lab's fft2(channel - mean) in exact
//   arithmetic. In floating point the lab's DC is a rounding residue whose sign flips the DC phasor.
// - A constant channel has an all-zero spectrum and no phase: its phase-only image is 0. Divisors below TINY give 0.
import { percentile } from '@/core/numeric';
import { blur, TINY } from '../derive';
import { fft2 } from './fft';
import type { GroupFn } from './types';

/** (f0, f1) in cycles per pixel: an octave below the lab's band, the lab's, an octave above. */
export const BANDS: readonly [number, number][] = [
  [0.0175, 0.035],
  [0.035, 0.07],
  [0.07, 0.14],
];

interface Spectrum {
  re: Float64Array;
  im: Float64Array;
}

/** fft2(ch) with DC = 0; null for a constant channel (an all-zero spectrum). */
function spectrum(ch: Float32Array, n: number): Spectrum | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of ch) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  if (lo === hi) return null;
  const re = Float64Array.from(ch);
  const im = new Float64Array(n * n);
  fft2(re, im, n);
  re[0] = 0;
  im[0] = 0;
  return { re, im };
}

/** amp * exp(i angle(F)), with amp = 1 when omitted; exp(i angle(0)) = 1, as numpy (and for a constant channel). */
function phasor(F: Spectrum | null, n: number, amp?: Float64Array): Spectrum {
  const re = new Float64Array(n * n);
  const im = new Float64Array(n * n);
  for (let i = 0; i < n * n; i++) {
    const s = amp ? amp[i] : 1;
    const a = F ? Math.sqrt(F.re[i] * F.re[i] + F.im[i] * F.im[i]) : 0;
    if (a > 0) {
      re[i] = (s * F!.re[i]) / a;
      im[i] = (s * F!.im[i]) / a;
    } else re[i] = s;
  }
  return { re, im };
}

/** F times the lab's Gaussian ring exp(-((|f| - mid) / half)^2), |f| from numpy.fft.fftfreq. Zero for null. */
function ring(F: Spectrum | null, n: number, f0: number, f1: number): Spectrum {
  const re = new Float64Array(n * n);
  const im = new Float64Array(n * n);
  if (!F) return { re, im };
  const freq = (k: number) => (k < n / 2 ? k : k - n) / n;
  const mid = (f0 + f1) / 2;
  const half = (f1 - f0) / 2;
  for (let y = 0; y < n; y++) {
    const fy = freq(y);
    for (let x = 0; x < n; x++) {
      const fx = freq(x);
      const g = Math.exp(-(((Math.sqrt(fx * fx + fy * fy) - mid) / half) ** 2));
      re[y * n + x] = F.re[y * n + x] * g;
      im[y * n + x] = F.im[y * n + x] * g;
    }
  }
  return { re, im };
}

/**
 * real(ifft2(X)) and real(ifft2(Y)) from one complex inverse: X and Y are Hermitian (spectra of real images, kept
 * Hermitian by the phasor and the radial ring), so ifft2(X + iY) = x + iy.
 */
function inverseReal2(X: Spectrum, Y: Spectrum | null, n: number): [Float64Array, Float64Array] {
  const re = X.re;
  const im = X.im;
  if (Y) {
    for (let i = 0; i < n * n; i++) {
      const xr = re[i];
      const xi = im[i];
      re[i] = xr - Y.im[i];
      im[i] = xi + Y.re[i];
    }
  }
  fft2(re, im, n, true);
  return [re, im];
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** lab _phase_only without its 0.55 gamma (moved to the shader): clip(b / p99.5(b)), b = blur(|r|, 1.3). */
function phaseImage(r: Float64Array, n: number): Float64Array {
  for (let i = 0; i < r.length; i++) r[i] = Math.abs(r[i]);
  const b = blur(r, n, 1.3);
  const p = percentile(b, 99.5);
  for (let i = 0; i < b.length; i++) b[i] = Math.abs(p) < TINY ? 0 : clamp01(b[i] / p);
  return b;
}

/** lab fourier_swap before its ramp: r scaled p1..p99.5. */
function swapImage(r: Float64Array): Float64Array {
  const lo = percentile(r, 1);
  const span = percentile(r, 99.5) - lo;
  for (let i = 0; i < r.length; i++) r[i] = Math.abs(span) < TINY ? 0 : clamp01((r[i] - lo) / span);
  return r;
}

/** lab fourier_bandpass before its colouring: 0.5 + r / (2 p99.5(|r|)). */
function bandImage(r: Float64Array): Float64Array {
  const p2 = 2 * percentile(r.map(Math.abs), 99.5);
  for (let i = 0; i < r.length; i++) r[i] = clamp01(0.5 + (Math.abs(p2) < TINY ? 0 : r[i] / p2));
  return r;
}

/**
 * The spectrum's field view: log1p(|F|) with the zero frequency moved to the centre (numpy fftshift), over its max.
 * `amp` is |F| of spectrum(), whose DC is 0: the centre pixel is 0 and the max is the strongest real frequency.
 */
function spectrumImage(amp: Float64Array, n: number): Float64Array {
  const s = new Float64Array(n * n);
  const h = n / 2; // n is a power of two (radix-2 FFT): the shift is a swap of quadrants
  let max = 0;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const v = Math.log1p(amp[((y + h) % n) * n + ((x + h) % n)]);
      s[y * n + x] = v;
      if (v > max) max = v;
    }
  for (let i = 0; i < s.length; i++) s[i] = max < TINY ? 0 : s[i] / max;
  return s;
}

/** Writes a float64 channel into channel j of an interleaved 4-channel texture. */
function put(tex: Float32Array, j: number, c: Float64Array): void {
  for (let i = 0; i < c.length; i++) tex[4 * i + j] = c[i];
}

/** uF0 = (phase lum, phase eq, phase nx, swap: amplitude of lum, phase of eq); uF1 = (band low, mid, high,
 * spectrum of lum). */
export const fourier: GroupFn<'fourier'> = (f) => {
  const n = f.size;
  const F0 = new Float32Array(4 * n * n);
  const F1 = new Float32Array(4 * n * n);
  const lum = spectrum(f.lum, n);
  const eq = spectrum(f.eq, n);
  const nx = spectrum(f.nx, n);
  // seven real images from four complex inverses; a constant channel's phase image stays 0
  const phase = (F: Spectrum | null, r: Float64Array) => (F ? phaseImage(r, n) : new Float64Array(n * n));

  let [a, b] = inverseReal2(phasor(lum, n), phasor(eq, n), n);
  put(F0, 0, phase(lum, a));
  put(F0, 1, phase(eq, b));

  const amp = new Float64Array(n * n);
  if (lum) for (let i = 0; i < amp.length; i++) amp[i] = Math.sqrt(lum.re[i] ** 2 + lum.im[i] ** 2);
  [a, b] = inverseReal2(phasor(nx, n), phasor(eq, n, amp), n);
  put(F0, 2, phase(nx, a));
  put(F0, 3, swapImage(b));

  const [[l0, l1], [m0, m1], [h0, h1]] = BANDS;
  [a, b] = inverseReal2(ring(lum, n, l0, l1), ring(lum, n, m0, m1), n);
  put(F1, 0, bandImage(a));
  put(F1, 1, bandImage(b));
  [a] = inverseReal2(ring(lum, n, h0, h1), null, n);
  put(F1, 2, bandImage(a));
  put(F1, 3, spectrumImage(amp, n));

  return [
    { name: 'uF0', format: 'RGBA32F', size: n, data: F0 },
    { name: 'uF1', format: 'RGBA32F', size: n, data: F1 },
  ];
};
