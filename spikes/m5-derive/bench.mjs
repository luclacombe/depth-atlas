// M5 spike: how long the CPU steps of the new looks take in plain JS at 1024 (V8, the engine Chrome's derive
// worker runs). Synthetic data: only the operation counts matter here, not the pictures. Run: node bench.mjs
// Results and what they decide: README.md.
const N = 1024;
const N2 = N * N;
const now = () => performance.now();

// ---------------- FFT (iterative radix-2, rows then columns, Float64; as spikes/m4-models/src/bench.ts) ----------
const TW = (() => {
  const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2);
  for (let k = 0; k < N / 2; k++) { cos[k] = Math.cos((2 * Math.PI * k) / N); sin[k] = Math.sin((2 * Math.PI * k) / N); }
  return { cos, sin };
})();
function fft1(re, im, n, inv) {
  const { cos, sin } = TW;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const step = n / len, half = len >> 1;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < half; k++) {
        const wr = cos[k * step], wi = inv ? sin[k * step] : -sin[k * step];
        const a = i + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
  }
}
function fft2(re, im, inv = false) {
  const r = new Float64Array(N), c = new Float64Array(N);
  for (let y = 0; y < N; y++) {
    r.set(re.subarray(y * N, y * N + N)); c.set(im.subarray(y * N, y * N + N));
    fft1(r, c, N, inv);
    re.set(r, y * N); im.set(c, y * N);
  }
  for (let x = 0; x < N; x++) {
    for (let y = 0; y < N; y++) { r[y] = re[y * N + x]; c[y] = im[y * N + x]; }
    fft1(r, c, N, inv);
    for (let y = 0; y < N; y++) { re[y * N + x] = r[y]; im[y * N + x] = c[y]; }
  }
  if (inv) for (let i = 0; i < N2; i++) { re[i] /= N2; im[i] /= N2; }
}
const forward = (a) => {
  let m = 0;
  for (let i = 0; i < N2; i++) m += a[i];
  m /= N2;
  const re = new Float64Array(N2), im = new Float64Array(N2);
  for (let i = 0; i < N2; i++) re[i] = a[i] - m;
  fft2(re, im);
  return { re, im };
};

// ---------------- blur (separable Gaussian, reflect, radius int(4s + 0.5): derive.ts) ----------------
function blur(a, s) {
  const r = Math.trunc(4 * s + 0.5);
  const w = new Float64Array(r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) sum += Math.exp(-0.5 * (i * i) / (s * s));
  for (let i = 0; i <= r; i++) w[i] = Math.exp(-0.5 * (i * i) / (s * s)) / sum;
  const refl = (i) => { const p = 2 * N; i %= p; if (i < 0) i += p; return i < N ? i : p - 1 - i; };
  const tmp = new Float32Array(N2), out = new Float32Array(N2), acc = new Float64Array(N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) acc[x] = a[y * N + x] * w[0];
    for (let j = 1; j <= r; j++) {
      const ra = refl(y - j) * N, rb = refl(y + j) * N;
      for (let x = 0; x < N; x++) acc[x] += (a[ra + x] + a[rb + x]) * w[j];
    }
    tmp.set(acc, y * N);
  }
  const line = new Float64Array(N + 2 * r);
  for (let y = 0; y < N; y++) {
    for (let i = 0; i < N + 2 * r; i++) line[i] = tmp[y * N + refl(i - r)];
    for (let x = 0; x < N; x++) {
      let v = line[x + r] * w[0];
      for (let j = 1; j <= r; j++) v += (line[x + r - j] + line[x + r + j]) * w[j];
      out[y * N + x] = v;
    }
  }
  return out;
}

// ---------------- percentiles: full sort vs selection ----------------
function pctSort(a, q) {
  const s = Float64Array.from(a).sort();
  const p = (q / 100) * (s.length - 1), lo = Math.floor(p);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (p - lo);
}
function select(arr, k) { // in place, k-th smallest (Floyd-Rivest-lite: Hoare quickselect, median of 3)
  let l = 0, r = arr.length - 1;
  while (r > l) {
    const m = (l + r) >> 1;
    if (arr[m] < arr[l]) { const t = arr[m]; arr[m] = arr[l]; arr[l] = t; }
    if (arr[r] < arr[l]) { const t = arr[r]; arr[r] = arr[l]; arr[l] = t; }
    if (arr[r] < arr[m]) { const t = arr[r]; arr[r] = arr[m]; arr[m] = t; }
    const pivot = arr[m];
    let i = l, j = r;
    while (i <= j) {
      while (arr[i] < pivot) i++;
      while (arr[j] > pivot) j--;
      if (i <= j) { const t = arr[i]; arr[i] = arr[j]; arr[j] = t; i++; j--; }
    }
    if (k <= j) r = j; else if (k >= i) l = i; else return arr[k];
  }
  return arr[k];
}
function pctSelect(a, q) {
  const s = Float64Array.from(a);
  const p = (q / 100) * (s.length - 1), lo = Math.floor(p);
  const v0 = select(s, lo);
  let v1 = Infinity; // the next order statistic is the minimum of the part right of lo
  for (let i = lo + 1; i < s.length; i++) if (s[i] < v1) v1 = s[i];
  return lo + 1 < s.length ? v0 + (v1 - v0) * (p - lo) : v0;
}

// ---------------- synthetic fields ----------------
const lum = new Float32Array(N2), eq = new Float32Array(N2), nx = new Float32Array(N2), ny = new Float32Array(N2), nz = new Float32Array(N2);
for (let y = 0; y < N; y++)
  for (let x = 0; x < N; x++) {
    const i = y * N + x, dx = (x - 512) / 300, dy = (y - 480) / 340;
    const d = Math.max(0, 1 - dx * dx - dy * dy);
    eq[i] = d;
    lum[i] = 0.5 + 0.3 * Math.sin(x * 0.05) * Math.cos(y * 0.031) + 0.1 * (((i * 2654435761) >>> 0) % 997) / 997;
    const gx = -dx / 150, gy = -dy / 170, len = Math.hypot(gx * 500, gy * 500, 1);
    nx[i] = (-gx * 500) / len; ny[i] = (-gy * 500) / len; nz[i] = 1 / len;
  }

function timeIt(label, fn, reps = 3) {
  fn(); // warm-up (JIT)
  const ts = [];
  for (let k = 0; k < reps; k++) { const t = now(); fn(); ts.push(now() - t); }
  ts.sort((a, b) => a - b);
  const ms = Math.round(ts[Math.floor(reps / 2)]);
  console.log(JSON.stringify({ step: label, ms }));
  return ms;
}

// ---------------- 1. percentile: sort vs selection ----------------
timeIt('percentile, full sort (1M values)', () => pctSort(lum, 99.5));
timeIt('percentile, selection (1M values)', () => pctSelect(lum, 99.5));
{
  const a = pctSort(lum, 99.5), b = pctSelect(lum, 99.5);
  console.log(JSON.stringify({ check: 'selection equals sort', equal: a === b }));
}

// ---------------- 2. fourier field group ----------------
function phaseOnly(F) {
  const re = new Float64Array(N2), im = new Float64Array(N2);
  for (let i = 0; i < N2; i++) { const m = Math.hypot(F.re[i], F.im[i]) || 1; re[i] = F.re[i] / m; im[i] = F.im[i] / m; }
  fft2(re, im, true);
  const r = new Float32Array(N2);
  for (let i = 0; i < N2; i++) r[i] = Math.abs(re[i]);
  const b = blur(r, 1.3);
  const hi = pctSelect(b, 99.5);
  for (let i = 0; i < N2; i++) b[i] = Math.min(1, Math.max(0, b[i] / hi));
  return b;
}
function fourierGroup() {
  const FL = forward(lum), FE = forward(eq), FN = forward(nx);
  const rgb = [phaseOnly(FL), phaseOnly(FE), phaseOnly(FN)];
  // swap: amplitude of the photo with the phase of the depth
  const re = new Float64Array(N2), im = new Float64Array(N2);
  for (let i = 0; i < N2; i++) {
    const A = Math.hypot(FL.re[i], FL.im[i]), ph = Math.atan2(FE.im[i], FE.re[i]);
    re[i] = A * Math.cos(ph); im[i] = A * Math.sin(ph);
  }
  fft2(re, im, true);
  const lo = pctSelect(re, 1), hi = pctSelect(re, 99.5);
  // three bands of the photo
  for (const [f0, f1] of [[0.0175, 0.035], [0.035, 0.07], [0.07, 0.14]]) {
    const br = new Float64Array(N2), bi = new Float64Array(N2);
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const fy = (y < N / 2 ? y : y - N) / N, fx = (x < N / 2 ? x : x - N) / N;
        const f = Math.hypot(fx, fy), g = Math.exp(-(((f - (f0 + f1) / 2) / ((f1 - f0) / 2)) ** 2));
        const i = y * N + x;
        br[i] = FL.re[i] * g; bi[i] = FL.im[i] * g;
      }
    fft2(br, bi, true);
    const abs = new Float64Array(N2);
    for (let i = 0; i < N2; i++) abs[i] = Math.abs(br[i]);
    pctSelect(abs, 99.5);
  }
  return { rgb, lo, hi };
}
timeIt('fourier group: 3 forward + 7 inverse FFTs, 3 blurs, 6 percentiles', fourierGroup, 3);

// ---------------- 3. relief field (Frankot-Chellappa + detail + CLAHE 16-bit) ----------------
function clahe16(src, clipLimit = 2.5, tiles = 8) {
  // OpenCV-style CLAHE on uint16: per-tile 65536-bin histogram, clip, redistribute, LUT, bilinear between tiles.
  // Not an exact port (the build unit ports cv2 exactly, with vectors): this is for timing only.
  const T = N / tiles, area = T * T, bins = 65536;
  const clip = Math.max(Math.trunc((clipLimit * area) / bins), 1), scale = 65535 / area;
  const luts = new Uint16Array(tiles * tiles * bins);
  const hist = new Int32Array(bins);
  for (let ty = 0; ty < tiles; ty++)
    for (let tx = 0; tx < tiles; tx++) {
      hist.fill(0);
      for (let y = ty * T; y < (ty + 1) * T; y++) for (let x = tx * T; x < (tx + 1) * T; x++) hist[src[y * N + x]]++;
      let excess = 0;
      for (let b = 0; b < bins; b++) if (hist[b] > clip) { excess += hist[b] - clip; hist[b] = clip; }
      const batch = Math.trunc(excess / bins), resid = excess - batch * bins;
      for (let b = 0; b < bins; b++) hist[b] += batch;
      if (resid > 0) { const step = Math.max(Math.trunc(bins / resid), 1); for (let b = 0, r = resid; b < bins && r > 0; b += step, r--) hist[b]++; }
      const off = (ty * tiles + tx) * bins;
      let sum = 0;
      for (let b = 0; b < bins; b++) { sum += hist[b]; luts[off + b] = Math.min(65535, Math.round(sum * scale)); }
    }
  const out = new Float32Array(N2);
  for (let y = 0; y < N; y++) {
    const ty = (y - T / 2) / T, ty0 = Math.max(0, Math.floor(ty)), ty1 = Math.min(tiles - 1, ty0 + 1), wy = Math.min(1, Math.max(0, ty - ty0));
    for (let x = 0; x < N; x++) {
      const tx = (x - T / 2) / T, tx0 = Math.max(0, Math.floor(tx)), tx1 = Math.min(tiles - 1, tx0 + 1), wx = Math.min(1, Math.max(0, tx - tx0));
      const v = src[y * N + x];
      const a = luts[(ty0 * tiles + tx0) * bins + v], b = luts[(ty0 * tiles + tx1) * bins + v];
      const c = luts[(ty1 * tiles + tx0) * bins + v], d = luts[(ty1 * tiles + tx1) * bins + v];
      out[y * N + x] = ((a * (1 - wx) + b * wx) * (1 - wy) + (c * (1 - wx) + d * wx) * wy) / 65535;
    }
  }
  return out;
}
function reliefField() {
  const P = { re: new Float64Array(N2), im: new Float64Array(N2) }, Q = { re: new Float64Array(N2), im: new Float64Array(N2) };
  for (let i = 0; i < N2; i++) { const z = Math.min(1, Math.max(0.25, nz[i])); P.re[i] = -nx[i] / z; Q.re[i] = -ny[i] / z; }
  fft2(P.re, P.im); fft2(Q.re, Q.im);
  const Zr = new Float64Array(N2), Zi = new Float64Array(N2);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const i = y * N + x;
      const wy = (2 * Math.PI * (y < N / 2 ? y : y - N)) / N, wx = (2 * Math.PI * (x < N / 2 ? x : x - N)) / N;
      const d = wx * wx + wy * wy + 1e-9;
      // (-1j*wx*P - 1j*wy*Q) / d
      Zr[i] = (wx * P.im[i] + wy * Q.im[i]) / d; Zi[i] = (-wx * P.re[i] - wy * Q.re[i]) / d;
    }
  Zr[0] = 0; Zi[0] = 0;
  fft2(Zr, Zi, true);
  const Z = Float32Array.from(Zr), Zb = blur(Z, 10);
  let m = 0, v = 0;
  for (let i = 0; i < N2; i++) m += Z[i] - Zb[i];
  m /= N2;
  for (let i = 0; i < N2; i++) v += (Z[i] - Zb[i] - m) ** 2;
  const sd = Math.sqrt(v / N2) || 1;
  const u16 = new Uint16Array(N2);
  for (let i = 0; i < N2; i++) u16[i] = Math.round(Math.min(1, Math.max(0, eq[i] + (0.08 * (Z[i] - Zb[i])) / sd)) * 65535);
  return clahe16(u16);
}
timeIt('relief: 2 forward + 1 inverse FFT, blur sigma 10, CLAHE 16-bit', reliefField, 3);
timeIt('  of which CLAHE 16-bit alone', () => clahe16(Uint16Array.from(eq, (v) => Math.round(v * 65535))), 3);

// ---------------- 4. DINO reduction: PCA (covariance + symmetric eigen) -> 6 components -> 1024 colours ----------
const G = 37, D = 384, K = 6;
const feats = new Float32Array(G * G * D);
for (let i = 0; i < feats.length; i++) feats[i] = Math.sin(i * 0.37) + 0.2 * Math.cos(i * 0.011) + (((i * 2654435761) >>> 0) % 1000) / 2000;

function covariance(X, rows, d) {
  const mu = new Float64Array(d);
  for (let r = 0; r < rows; r++) for (let j = 0; j < d; j++) mu[j] += X[r * d + j];
  for (let j = 0; j < d; j++) mu[j] /= rows;
  const C = new Float64Array(d * d), row = new Float64Array(d);
  for (let r = 0; r < rows; r++) {
    for (let j = 0; j < d; j++) row[j] = X[r * d + j] - mu[j];
    for (let a = 0; a < d; a++) { const ra = row[a]; const o = a * d; for (let b = a; b < d; b++) C[o + b] += ra * row[b]; }
  }
  for (let a = 0; a < d; a++) for (let b = a; b < d; b++) C[b * d + a] = C[a * d + b];
  return { C, mu };
}
// Symmetric eigen-decomposition: Householder tridiagonalisation + implicit QL (tred2 / tql2, as in JAMA, public domain).
function eigSym(A, n) {
  const V = Float64Array.from(A), d = new Float64Array(n), e = new Float64Array(n);
  const at = (i, j) => V[i * n + j];
  for (let j = 0; j < n; j++) d[j] = at(n - 1, j);
  for (let i = n - 1; i > 0; i--) {
    let scale = 0, h = 0;
    for (let k = 0; k < i; k++) scale += Math.abs(d[k]);
    if (scale === 0) {
      e[i] = d[i - 1];
      for (let j = 0; j < i; j++) { d[j] = at(i - 1, j); V[i * n + j] = 0; V[j * n + i] = 0; }
    } else {
      for (let k = 0; k < i; k++) { d[k] /= scale; h += d[k] * d[k]; }
      let f = d[i - 1], g = Math.sqrt(h);
      if (f > 0) g = -g;
      e[i] = scale * g; h -= f * g; d[i - 1] = f - g;
      for (let j = 0; j < i; j++) e[j] = 0;
      for (let j = 0; j < i; j++) {
        f = d[j]; V[j * n + i] = f; g = e[j] + at(j, j) * f;
        for (let k = j + 1; k <= i - 1; k++) { g += at(k, j) * d[k]; e[k] += at(k, j) * f; }
        e[j] = g;
      }
      f = 0;
      for (let j = 0; j < i; j++) { e[j] /= h; f += e[j] * d[j]; }
      const hh = f / (h + h);
      for (let j = 0; j < i; j++) e[j] -= hh * d[j];
      for (let j = 0; j < i; j++) {
        f = d[j]; g = e[j];
        for (let k = j; k <= i - 1; k++) V[k * n + j] -= f * e[k] + g * d[k];
        d[j] = at(i - 1, j); V[i * n + j] = 0;
      }
    }
    d[i] = h;
  }
  for (let i = 0; i < n - 1; i++) {
    V[(n - 1) * n + i] = at(i, i); V[i * n + i] = 1;
    const h = d[i + 1];
    if (h !== 0) {
      for (let k = 0; k <= i; k++) d[k] = at(k, i + 1) / h;
      for (let j = 0; j <= i; j++) {
        let g = 0;
        for (let k = 0; k <= i; k++) g += at(k, i + 1) * at(k, j);
        for (let k = 0; k <= i; k++) V[k * n + j] -= g * d[k];
      }
    }
    for (let k = 0; k <= i; k++) V[k * n + i + 1] = 0;
  }
  for (let j = 0; j < n; j++) { d[j] = at(n - 1, j); V[(n - 1) * n + j] = 0; }
  V[(n - 1) * n + n - 1] = 1; e[0] = 0;
  // tql2
  for (let i = 1; i < n; i++) e[i - 1] = e[i];
  e[n - 1] = 0;
  let f = 0, tst1 = 0;
  const eps = 2 ** -52;
  for (let l = 0; l < n; l++) {
    tst1 = Math.max(tst1, Math.abs(d[l]) + Math.abs(e[l]));
    let m = l;
    while (m < n) { if (Math.abs(e[m]) <= eps * tst1) break; m++; }
    if (m > l) {
      do {
        let g = d[l], p = (d[l + 1] - g) / (2 * e[l]), r = Math.hypot(p, 1);
        if (p < 0) r = -r;
        d[l] = e[l] / (p + r); d[l + 1] = e[l] * (p + r);
        const dl1 = d[l + 1];
        let h = g - d[l];
        for (let i = l + 2; i < n; i++) d[i] -= h;
        f += h;
        p = d[m];
        let c = 1, c2 = c, c3 = c, s = 0, s2 = 0;
        const el1 = e[l + 1];
        for (let i = m - 1; i >= l; i--) {
          c3 = c2; c2 = c; s2 = s;
          g = c * e[i]; h = c * p; r = Math.hypot(p, e[i]); e[i + 1] = s * r; s = e[i] / r; c = p / r;
          p = c * d[i] - s * g; d[i + 1] = h + s * (c * g + s * d[i]);
          for (let k = 0; k < n; k++) { h = V[k * n + i + 1]; V[k * n + i + 1] = s * V[k * n + i] + c * h; V[k * n + i] = c * V[k * n + i] - s * h; }
        }
        p = (-s * s2 * c3 * el1 * e[l]) / dl1; e[l] = s * p; d[l] = c * p;
      } while (Math.abs(e[l]) > eps * tst1);
    }
    d[l] += f; e[l] = 0;
  }
  return { values: d, vectors: V }; // eigenvalues unsorted; vector j = column j
}

function cubicUp(src, g, out) { // cv2.resize INTER_CUBIC (a = -0.75, half-pixel centres, replicate border)
  const A = -0.75, sc = g / N;
  const W = (t) => { t = Math.abs(t); return t <= 1 ? ((A + 2) * t - (A + 3)) * t * t + 1 : t < 2 ? ((A * t - 5 * A) * t + 8 * A) * t - 4 * A : 0; };
  const idx = new Int32Array(N * 4), wt = new Float64Array(N * 4);
  for (let x = 0; x < N; x++) {
    const s = (x + 0.5) * sc - 0.5, i0 = Math.floor(s), f = s - i0;
    for (let k = 0; k < 4; k++) { idx[x * 4 + k] = Math.min(g - 1, Math.max(0, i0 - 1 + k)); wt[x * 4 + k] = W(f + 1 - k); }
  }
  const tmp = new Float64Array(g * N);
  for (let y = 0; y < g; y++) for (let x = 0; x < N; x++) { let v = 0; for (let k = 0; k < 4; k++) v += src[y * g + idx[x * 4 + k]] * wt[x * 4 + k]; tmp[y * N + x] = v; }
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let v = 0; for (let k = 0; k < 4; k++) v += tmp[idx[y * 4 + k] * N + x] * wt[y * 4 + k]; out[y * N + x] = v; }
}
function box(a, r) { // cv2.blur (2r+1)^2, BORDER_REFLECT_101, running sums
  const refl = (i) => (i < 0 ? -i : i >= N ? 2 * N - 2 - i : i), k = 2 * r + 1;
  const tmp = new Float64Array(N2), out = new Float32Array(N2);
  for (let y = 0; y < N; y++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += a[y * N + refl(i)];
    for (let x = 0; x < N; x++) { tmp[y * N + x] = s / k; s += a[y * N + refl(x + r + 1)] - a[y * N + refl(x - r)]; }
  }
  for (let x = 0; x < N; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += tmp[refl(i) * N + x];
    for (let y = 0; y < N; y++) { out[y * N + x] = s / k; s += tmp[refl(y + r + 1) * N + x] - tmp[refl(y - r) * N + x]; }
  }
  return out;
}
function guidedPrep(I, r) {
  const mI = box(I, r), II = new Float32Array(N2);
  for (let i = 0; i < N2; i++) II[i] = I[i] * I[i];
  const mII = box(II, r);
  return { mI, mII };
}
function guided(I, p, r, eps, prep) {
  const Ip = new Float32Array(N2);
  for (let i = 0; i < N2; i++) Ip[i] = I[i] * p[i];
  const mp = box(p, r), mIp = box(Ip, r), a = new Float32Array(N2), b = new Float32Array(N2);
  for (let i = 0; i < N2; i++) {
    a[i] = (mIp[i] - prep.mI[i] * mp[i]) / (prep.mII[i] - prep.mI[i] * prep.mI[i] + eps);
    b[i] = mp[i] - a[i] * prep.mI[i];
  }
  const ma = box(a, r), mb = box(b, r), out = new Float32Array(N2);
  for (let i = 0; i < N2; i++) out[i] = ma[i] * I[i] + mb[i];
  return out;
}

let eigMs = 0, covMs = 0;
function dinoReduction() {
  let t = now();
  const { C, mu } = covariance(feats, G * G, D); // worst case: every patch is subject
  covMs = now() - t;
  t = now();
  const { values, vectors } = eigSym(C, D);
  eigMs = now() - t;
  const order = Array.from(values.keys()).sort((a, b) => values[b] - values[a]).slice(0, K);
  const comps = order.map((j) => {
    const c = new Float64Array(G * G);
    for (let p = 0; p < G * G; p++) { let s = 0; for (let q = 0; q < D; q++) s += (feats[p * D + q] - mu[q]) * vectors[q * D + j]; c[p] = s; }
    return c;
  });
  const prep = guidedPrep(lum, 8);
  const up = new Float32Array(N2);
  const out = [];
  for (const c of comps) {
    cubicUp(c, G, up);
    const g = guided(lum, up, 8, 1e-3, prep);
    const lo = pctSelect(g, 2), hi = pctSelect(g, 98);
    for (let i = 0; i < N2; i++) g[i] = Math.min(1, Math.max(0, (g[i] - lo) / (hi - lo)));
    out.push(g);
  }
  blur(out[0], 2); // dino_topo's smoothed first component
  return { values, order };
}
timeIt('DINO reduction total (covariance, eigen, 6 x cubic + guided + 2 percentiles, 1 blur)', dinoReduction, 3);
console.log(JSON.stringify({ step: '  of which covariance 1369 x 384', ms: Math.round(covMs) }));
console.log(JSON.stringify({ step: '  of which symmetric eigen 384 x 384 (tred2 + tql2)', ms: Math.round(eigMs) }));
{
  // correctness of the eigen solver: |C v - lambda v| for the top vector
  const { C } = covariance(feats, G * G, D);
  const { values, vectors } = eigSym(C, D);
  let j = 0;
  for (let i = 1; i < D; i++) if (values[i] > values[j]) j = i;
  let err = 0, norm = 0;
  for (let a = 0; a < D; a++) {
    let s = 0;
    for (let b = 0; b < D; b++) s += C[a * D + b] * vectors[b * D + j];
    err = Math.max(err, Math.abs(s - values[j] * vectors[a * D + j]));
    norm = Math.max(norm, Math.abs(values[j]));
  }
  console.log(JSON.stringify({ check: 'top eigenpair residual / eigenvalue', value: err / norm }));
}
