// PNG helpers for the browser tests (node side): decode, area-downsample like the goldens, compare (effects.md §5).
import { PNG } from 'pngjs';

export interface Rgba {
  width: number;
  height: number;
  data: Uint8Array; // RGBA8, row-major, y down
}

export function decodePng(buf: Buffer): Rgba {
  const p = PNG.sync.read(buf);
  return {
    width: p.width,
    height: p.height,
    data: new Uint8Array(p.data.buffer, p.data.byteOffset, p.data.length),
  };
}

export function encodePng(img: Rgba): Buffer {
  const p = new PNG({ width: img.width, height: img.height });
  p.data = Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length);
  return PNG.sync.write(p);
}

/** np.round: half to even. */
export function roundHalfEven(x: number): number {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

/** Exact 2x area downsample of an 8-bit image, rounded half to even (cv2 INTER_AREA + np.round, as the goldens). */
export function areaDown2(img: Rgba): Rgba {
  const w = img.width / 2;
  const h = img.height / 2;
  const out = new Uint8Array(w * h * 4);
  const s = img.data;
  const W = img.width;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let c = 0; c < 4; c++) {
        const i = (2 * y * W + 2 * x) * 4 + c;
        const sum = s[i] + s[i + 4] + s[i + W * 4] + s[i + W * 4 + 4];
        out[(y * w + x) * 4 + c] = roundHalfEven(sum / 4);
      }
  return { width: w, height: h, data: out };
}

/** Separable Gaussian (truncate 4 sigma, mirror at the edges like scipy's 'reflect') of one channel. */
function blurChannel(img: Rgba, c: number, sigma: number): Float64Array {
  const r = Math.ceil(4 * sigma);
  const k: number[] = [];
  let sum = 0;
  for (let i = -r; i <= r; i++) {
    const v = Math.exp((-0.5 * i * i) / (sigma * sigma));
    k.push(v);
    sum += v;
  }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  const { width: w, height: h } = img;
  const refl = (i: number, n: number) => {
    while (i < 0 || i >= n) i = i < 0 ? -i - 1 : 2 * n - i - 1;
    return i;
  };
  const tmp = new Float64Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let j = -r; j <= r; j++) a += k[j + r] * img.data[(refl(y + j, h) * w + x) * 4 + c];
      tmp[y * w + x] = a;
    }
  const out = new Float64Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let a = 0;
      for (let j = -r; j <= r; j++) a += k[j + r] * tmp[y * w + refl(x + j, w)];
      out[y * w + x] = a;
    }
  return out;
}

export interface Comparison {
  /** Per channel (R, G, B) mean absolute error after the blur, in 8-bit levels. */
  mae: [number, number, number];
  /** Per channel 99th percentile of the blurred absolute error, in 8-bit levels. */
  p99: [number, number, number];
  /** Unblurred absolute difference, max over RGB, for the heatmap. */
  diff: Uint8Array;
}

/** effects.md §5: blur both with sigma 0.75 px, then per channel MAE and p99 of the absolute error. */
export function compare(actual: Rgba, golden: Rgba, sigma = 0.75): Comparison {
  if (actual.width !== golden.width || actual.height !== golden.height)
    throw new Error(`size ${actual.width}x${actual.height} vs golden ${golden.width}x${golden.height}`);
  const n = actual.width * actual.height;
  const mae: number[] = [];
  const p99: number[] = [];
  for (let c = 0; c < 3; c++) {
    const a = blurChannel(actual, c, sigma);
    const g = blurChannel(golden, c, sigma);
    const d = new Float64Array(n);
    let s = 0;
    for (let i = 0; i < n; i++) {
      d[i] = Math.abs(a[i] - g[i]);
      s += d[i];
    }
    mae.push(s / n);
    d.sort();
    p99.push(d[Math.min(n - 1, Math.floor(0.99 * (n - 1)))]);
  }
  const diff = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    let m = 0;
    for (let c = 0; c < 3; c++) m = Math.max(m, Math.abs(actual.data[i * 4 + c] - golden.data[i * 4 + c]));
    diff[i] = m;
  }
  return { mae: mae as Comparison['mae'], p99: p99 as Comparison['p99'], diff };
}

/** Diff heatmap: black = equal, then red -> yellow -> white as the error grows (x4 gain). */
export function heatmap(diff: Uint8Array, width: number, height: number): Rgba {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < diff.length; i++) {
    const v = Math.min(765, diff[i] * 4 * 3);
    out[i * 4] = Math.min(255, v);
    out[i * 4 + 1] = Math.min(255, Math.max(0, v - 255));
    out[i * 4 + 2] = Math.min(255, Math.max(0, v - 510));
    out[i * 4 + 3] = 255;
  }
  return { width, height, data: out };
}
