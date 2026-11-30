// Pure image maths for the signals pipeline (from spikes/browser-models/src/imageops.ts, M0).
// Resampling follows Pillow's Image.resize (separable, antialiased, 8-bit rounding after each pass), which is what
// the Python reference and HF's Python processors use. Not bit-exact: Pillow uses 22-bit fixed-point weights, so
// about 1 in 10^4 bicubic outputs differs by one 8-bit level (bilinear matches exactly).
import { percentileSorted } from '@/core/numeric';
import type { Features } from '@/core/signals-api';

export type Rgb = { data: Uint8ClampedArray; width: number; height: number }; // packed RGB, 3 bytes/pixel

export const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
export const IMAGENET_STD = [0.229, 0.224, 0.225] as const;
export const HALF = [0.5, 0.5, 0.5] as const;

/** RGBA8 (canvas ImageData layout) -> packed RGB. */
export function rgbaToRgb(rgba: Uint8ClampedArray, width: number, height: number): Rgb {
  const out = new Uint8ClampedArray(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    out[j] = rgba[i];
    out[j + 1] = rgba[i + 1];
    out[j + 2] = rgba[i + 2];
  }
  return { data: out, width, height };
}

type Filter = { support: number; fn: (x: number) => number };
const BICUBIC: Filter = {
  support: 2,
  fn: (x) => {
    const a = -0.5; // Pillow's bicubic
    x = Math.abs(x);
    if (x < 1) return ((a + 2) * x - (a + 3)) * x * x + 1;
    if (x < 2) return (((x - 5) * x + 8) * x - 4) * a;
    return 0;
  },
};
const BILINEAR: Filter = {
  support: 1,
  fn: (x) => {
    x = Math.abs(x);
    return x < 1 ? 1 - x : 0;
  },
};

/** Pillow's precompute_coeffs: per output index, first source index and normalised weights. */
function coeffs(inSize: number, outSize: number, f: Filter) {
  const scale = inSize / outSize;
  const filterscale = Math.max(scale, 1);
  const support = f.support * filterscale;
  const ss = 1 / filterscale;
  const starts = new Int32Array(outSize);
  const weights: Float64Array[] = [];
  for (let xx = 0; xx < outSize; xx++) {
    const center = (xx + 0.5) * scale;
    // Pillow truncates with a C cast; values are >= -support so trunc matches its clamp-to-0
    let xmin = Math.trunc(center - support + 0.5);
    if (xmin < 0) xmin = 0;
    let xmax = Math.trunc(center + support + 0.5);
    if (xmax > inSize) xmax = inSize;
    const n = xmax - xmin;
    const w = new Float64Array(n);
    let ww = 0;
    for (let x = 0; x < n; x++) {
      w[x] = f.fn((x + xmin - center + 0.5) * ss);
      ww += w[x];
    }
    if (ww !== 0) for (let x = 0; x < n; x++) w[x] /= ww;
    starts[xx] = xmin;
    weights.push(w);
  }
  return { starts, weights };
}

const clip8 = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

/** Pillow-compatible resize of packed RGB: horizontal pass, round to 8 bit, vertical pass, round. */
export function resizeRgb(img: Rgb, outW: number, outH: number, kind: 'bicubic' | 'bilinear'): Rgb {
  const f = kind === 'bicubic' ? BICUBIC : BILINEAR;
  const { width: W, height: H, data } = img;
  const cx = coeffs(W, outW, f);
  const cy = coeffs(H, outH, f);
  const tmp = new Uint8ClampedArray(outW * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < outW; x++) {
      const w = cx.weights[x];
      const s = cx.starts[x];
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < w.length; k++) {
        const p = (y * W + s + k) * 3;
        r += data[p] * w[k];
        g += data[p + 1] * w[k];
        b += data[p + 2] * w[k];
      }
      const q = (y * outW + x) * 3;
      tmp[q] = clip8(r);
      tmp[q + 1] = clip8(g);
      tmp[q + 2] = clip8(b);
    }
  }
  const out = new Uint8ClampedArray(outW * outH * 3);
  for (let y = 0; y < outH; y++) {
    const w = cy.weights[y];
    const s = cy.starts[y];
    for (let x = 0; x < outW; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = 0; k < w.length; k++) {
        const p = ((s + k) * outW + x) * 3;
        r += tmp[p] * w[k];
        g += tmp[p + 1] * w[k];
        b += tmp[p + 2] * w[k];
      }
      const q = (y * outW + x) * 3;
      out[q] = clip8(r);
      out[q + 1] = clip8(g);
      out[q + 2] = clip8(b);
    }
  }
  return { data: out, width: outW, height: outH };
}

/** RGB uint8 -> NCHW float32, (v/255 - mean) / std. */
export function toNchw(img: Rgb, mean: readonly number[], std: readonly number[]): Float32Array {
  const n = img.width * img.height;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) out[c * n + i] = (img.data[i * 3 + c] / 255 - mean[c]) / std[c];
  }
  return out;
}

/** Bilinear resize of a single-channel float map, half-pixel centres (= cv2 INTER_LINEAR), no antialias. */
export function bilinear(
  src: ArrayLike<number>,
  W: number,
  H: number,
  outW: number,
  outH: number,
): Float32Array {
  const out = new Float32Array(outW * outH);
  const sx = W / outW;
  const sy = H / outH;
  for (let y = 0; y < outH; y++) {
    let fy = (y + 0.5) * sy - 0.5;
    if (fy < 0) fy = 0;
    if (fy > H - 1) fy = H - 1;
    const y0 = Math.floor(fy);
    const y1 = Math.min(y0 + 1, H - 1);
    const ty = fy - y0;
    for (let x = 0; x < outW; x++) {
      let fx = (x + 0.5) * sx - 0.5;
      if (fx < 0) fx = 0;
      if (fx > W - 1) fx = W - 1;
      const x0 = Math.floor(fx);
      const x1 = Math.min(x0 + 1, W - 1);
      const tx = fx - x0;
      const a = src[y0 * W + x0] * (1 - tx) + src[y0 * W + x1] * tx;
      const b = src[y1 * W + x0] * (1 - tx) + src[y1 * W + x1] * tx;
      out[y * outW + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

/** (v - pLo) / (pHi - pLo) with numpy's percentiles over the whole crop, clamped to 0..1. A flat map gives 0. */
function stretch(v: Float32Array, qLo: number, qHi: number): { out: Float32Array; lo: number; hi: number } {
  const s = Float32Array.from(v).sort();
  const lo = percentileSorted(s, qLo, true);
  const hi = percentileSorted(s, qHi, true);
  const span = hi - lo;
  const out = new Float32Array(v.length);
  if (span > 0) {
    for (let i = 0; i < v.length; i++) {
      const x = (v[i] - lo) / span;
      out[i] = x < 0 ? 0 : x > 1 ? 1 : x;
    }
  }
  return { out, lo, hi };
}

/** Depth: p1..p99.5 (signals.md §1.3). */
export function normaliseDepth(d: Float32Array): { out: Float32Array; p1: number; p995: number } {
  const { out, lo, hi } = stretch(d, 1, 99.5);
  return { out, p1: lo, p995: hi };
}

/** TEED edges: p50..p99.5, because this export's output floor is about 0.44, not 0 (engine.md §3.1). */
export function stretchEdges(e: Float32Array): Float32Array {
  return stretch(e, 50, 99.5).out;
}

/** In place: the logistic sigmoid (both BiRefNet exports output logits). */
export function sigmoid(v: Float32Array): Float32Array {
  for (let i = 0; i < v.length; i++) v[i] = 1 / (1 + Math.exp(-v[i]));
  return v;
}

/** In place: clamp to 0..1. */
export function clamp01(v: Float32Array): Float32Array {
  for (let i = 0; i < v.length; i++) v[i] = v[i] < 0 ? 0 : v[i] > 1 ? 1 : v[i];
  return v;
}

/** Depth Anything V2 input: the 1024 crop resized to 518 (Pillow bicubic), ImageNet mean/std, NCHW. */
export function preprocessDepth(crop: Rgb, size = 518): { data: Float32Array; dims: number[] } {
  return {
    data: toNchw(resizeRgb(crop, size, size, 'bicubic'), IMAGENET_MEAN, IMAGENET_STD),
    dims: [1, 3, size, size],
  };
}

/** MODNet input: shortest edge 512, multiple of 32 (Pillow bilinear), mean/std 0.5, NCHW. */
export function preprocessMask(
  crop: Rgb,
  shortest = 512,
  multiple = 32,
): { data: Float32Array; dims: number[] } {
  const { width: w, height: h } = crop;
  const sc = shortest / Math.min(h, w);
  const nh = Math.max(multiple, Math.round((h * sc) / multiple) * multiple);
  const nw = Math.max(multiple, Math.round((w * sc) / multiple) * multiple);
  return { data: toNchw(resizeRgb(crop, nw, nh, 'bilinear'), HALF, HALF), dims: [1, 3, nh, nw] };
}

/** BiRefNet input: the square crop resized to `size` (Pillow bilinear; the 1024 export takes the 1024 crop as is),
 * ImageNet mean/std, NCHW. */
export function preprocessObject(crop: Rgb, size: number): { data: Float32Array; dims: number[] } {
  const img = crop.width === size && crop.height === size ? crop : resizeRgb(crop, size, size, 'bilinear');
  return { data: toNchw(img, IMAGENET_MEAN, IMAGENET_STD), dims: [1, 3, size, size] };
}

const TEED_BGR_MEAN = [104.007, 116.669, 122.679] as const;

/** TEED input: the crop as is, BGR, 0..255 minus the BGR mean, NCHW. */
export function preprocessEdges(crop: Rgb): { data: Float32Array; dims: number[] } {
  const n = crop.width * crop.height;
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 3; c++) out[c * n + i] = crop.data[i * 3 + 2 - c] - TEED_BGR_MEAN[c];
  return { data: out, dims: [1, 3, crop.height, crop.width] };
}

/** DINOv2 last_hidden_state [1, 1 + g * g, C] -> g x g x C patch features, the CLS token (row 0) dropped. */
export function toFeatures(hidden: Float32Array, dims: readonly number[]): Features {
  const c = dims[dims.length - 1];
  const tokens = dims[dims.length - 2] - 1;
  const grid = Math.round(Math.sqrt(tokens));
  if (grid * grid !== tokens) throw new Error(`features: ${tokens} patches is not a square grid`);
  return { grid, dims: c, data: hidden.slice(c, c * (1 + tokens)) };
}

export function toU16(v: Float32Array): Uint16Array {
  const o = new Uint16Array(v.length);
  for (let i = 0; i < v.length; i++) o[i] = Math.round(Math.min(1, Math.max(0, v[i])) * 65535);
  return o;
}

export function toU8(v: Float32Array): Uint8Array {
  const o = new Uint8Array(v.length);
  for (let i = 0; i < v.length; i++) o[i] = Math.round(Math.min(1, Math.max(0, v[i])) * 255);
  return o;
}
