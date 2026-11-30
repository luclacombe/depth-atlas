// Pure image maths for the signals pipeline. No DOM here except decodeCrop.
// Resampling follows Pillow's Image.resize (separable, antialiased, 8-bit rounding after each pass), which is
// what the Python reference and HF's Python processors use. Not bit-exact: Pillow uses 22-bit fixed-point
// weights, so about 1 in 10^4 bicubic outputs differs by one 8-bit level (bilinear matched exactly here).

export type Rgb = { data: Uint8ClampedArray; width: number; height: number }; // packed RGB, 3 bytes/pixel

/** Decode a blob, cap the long side at 2048, take the top-centred square of side min(W, H), draw it at `size`. */
export async function decodeCrop(blob: Blob, size = 1024): Promise<Rgb> {
  // Natural size (EXIF-oriented) from a probe bitmap. Spike shortcut: this decodes the full image once more
  // (inflates decode time and memory); the app reads naturalWidth/Height from an <img> per signals.md.
  const probe = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const W0 = probe.width, H0 = probe.height;
  probe.close();
  const k = Math.min(1, 2048 / Math.max(W0, H0));
  const W = Math.round(W0 * k), H = Math.round(H0 * k);
  const bmp = await createImageBitmap(blob, {
    imageOrientation: 'from-image', resizeWidth: W, resizeHeight: H, resizeQuality: 'high',
  });
  const side = Math.min(W, H);
  const sx = Math.floor((W - side) / 2), sy = 0; // top-centred
  const c = new OffscreenCanvas(size, size);
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bmp, sx, sy, side, side, 0, 0, size, size);
  bmp.close();
  const rgba = ctx.getImageData(0, 0, size, size).data;
  const out = new Uint8ClampedArray(size * size * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    out[j] = rgba[i]; out[j + 1] = rgba[i + 1]; out[j + 2] = rgba[i + 2];
  }
  return { data: out, width: size, height: size };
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
const BILINEAR: Filter = { support: 1, fn: (x) => { x = Math.abs(x); return x < 1 ? 1 - x : 0; } };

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
    let xmin = Math.trunc(center - support + 0.5); if (xmin < 0) xmin = 0;
    let xmax = Math.trunc(center + support + 0.5); if (xmax > inSize) xmax = inSize;
    const n = xmax - xmin;
    const w = new Float64Array(n);
    let ww = 0;
    for (let x = 0; x < n; x++) { w[x] = f.fn((x + xmin - center + 0.5) * ss); ww += w[x]; }
    if (ww !== 0) for (let x = 0; x < n; x++) w[x] /= ww;
    starts[xx] = xmin; weights.push(w);
  }
  return { starts, weights };
}

const clip8 = (v: number) => (v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v));

/** Pillow-compatible resize of packed RGB: horizontal pass, round to 8 bit, vertical pass, round. */
export function resizeRgb(img: Rgb, outW: number, outH: number, kind: 'bicubic' | 'bilinear'): Rgb {
  const f = kind === 'bicubic' ? BICUBIC : BILINEAR;
  const { width: W, height: H, data } = img;
  const cx = coeffs(W, outW, f), cy = coeffs(H, outH, f);
  const tmp = new Uint8ClampedArray(outW * H * 3);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < outW; x++) {
      const w = cx.weights[x], s = cx.starts[x];
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < w.length; k++) {
        const p = (y * W + s + k) * 3;
        r += data[p] * w[k]; g += data[p + 1] * w[k]; b += data[p + 2] * w[k];
      }
      const q = (y * outW + x) * 3;
      tmp[q] = clip8(r); tmp[q + 1] = clip8(g); tmp[q + 2] = clip8(b);
    }
  }
  const out = new Uint8ClampedArray(outW * outH * 3);
  for (let y = 0; y < outH; y++) {
    const w = cy.weights[y], s = cy.starts[y];
    for (let x = 0; x < outW; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < w.length; k++) {
        const p = ((s + k) * outW + x) * 3;
        r += tmp[p] * w[k]; g += tmp[p + 1] * w[k]; b += tmp[p + 2] * w[k];
      }
      const q = (y * outW + x) * 3;
      out[q] = clip8(r); out[q + 1] = clip8(g); out[q + 2] = clip8(b);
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

/** Bilinear resize of a single-channel float map, half-pixel centres (align_corners=False), no antialias. */
export function bilinear(src: Float32Array, W: number, H: number, outW: number, outH: number): Float32Array {
  const out = new Float32Array(outW * outH);
  const sx = W / outW, sy = H / outH;
  for (let y = 0; y < outH; y++) {
    let fy = (y + 0.5) * sy - 0.5; if (fy < 0) fy = 0; if (fy > H - 1) fy = H - 1;
    const y0 = Math.floor(fy), y1 = Math.min(y0 + 1, H - 1), ty = fy - y0;
    for (let x = 0; x < outW; x++) {
      let fx = (x + 0.5) * sx - 0.5; if (fx < 0) fx = 0; if (fx > W - 1) fx = W - 1;
      const x0 = Math.floor(fx), x1 = Math.min(x0 + 1, W - 1), tx = fx - x0;
      const a = src[y0 * W + x0] * (1 - tx) + src[y0 * W + x1] * tx;
      const b = src[y1 * W + x0] * (1 - tx) + src[y1 * W + x1] * tx;
      out[y * outW + x] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

/** numpy.percentile (linear interpolation) for q in 0..100. */
export function percentile(sorted: Float32Array, q: number): number {
  const pos = ((sorted.length - 1) * q) / 100;
  const lo = Math.floor(pos), hi = Math.min(lo + 1, sorted.length - 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** (d - p1) / (p99.5 - p1), clamped to 0..1. Returns the normalised map and the percentiles. */
export function normaliseDepth(d: Float32Array) {
  const s = Float32Array.from(d).sort();
  const p1 = percentile(s, 1), p995 = percentile(s, 99.5);
  const span = p995 - p1 || 1;
  const out = new Float32Array(d.length);
  for (let i = 0; i < d.length; i++) {
    const v = (d[i] - p1) / span;
    out[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }
  return { out, p1, p995 };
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
