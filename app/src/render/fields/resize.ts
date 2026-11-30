// Ports of OpenCV's cv2.resize on float32 images (modules/imgproc/src/resize.cpp), for the DINO field group
// (docs/spec/engine.md §4.2). OpenCV computes these in float32; every intermediate here goes through Math.fround
// so the results match cv2 to float32 rounding.

const f32 = Math.fround;
/** Fused multiply-add rounded once to float32, as cv2's arm64 build computes its cubic sums (the vectors come
 * from there; elsewhere cv2 may round twice, a 1-ulp difference). Exact for float32 operands but for a rare
 * double rounding. */
const fma = (a: number, b: number, c: number) => f32(a * b + c);

/** cv2's interpolateCubic: Keys cubic convolution with A = -0.75, in float32 (Horner steps fused). Weights for
 * taps x-1 .. x+2. */
function cubicWeights(x: number): [number, number, number, number] {
  const A = -0.75;
  const x1 = f32(x + 1);
  const w0 = fma(fma(fma(A, x1, -5 * A), x1, 8 * A), x1, -4 * A);
  const w1 = fma(f32(fma(A + 2, x, -(A + 3)) * x), x, 1);
  const ix = f32(1 - x);
  const w2 = fma(f32(fma(A + 2, ix, -(A + 3)) * ix), ix, 1);
  const w3 = f32(f32(f32(1 - w0) - w1) - w2);
  return [w0, w1, w2, w3];
}

interface CubicTable {
  /** Source index of tap k for output i, clamped to the image (cv2 replicates the border for cubic). */
  idx: Int32Array;
  w: Float32Array;
}

/** Per output index: 4 taps and weights. cv2 maps output centres back with scale = 1 / (dst / src), in double,
 * then rounds the position to float32 before splitting it into integer and fraction. */
function cubicTable(src: number, dst: number): CubicTable {
  const scale = 1 / (dst / src);
  const idx = new Int32Array(dst * 4);
  const w = new Float32Array(dst * 4);
  for (let i = 0; i < dst; i++) {
    const pos = f32((i + 0.5) * scale - 0.5);
    const s = Math.floor(pos);
    const ws = cubicWeights(f32(pos - s));
    for (let k = 0; k < 4; k++) {
      idx[i * 4 + k] = Math.min(Math.max(s - 1 + k, 0), src - 1);
      w[i * 4 + k] = ws[k];
    }
  }
  return { idx, w };
}

/**
 * cv2.resize(src, (dw, dh), interpolation=INTER_CUBIC): horizontal pass per source row, then vertical. The two
 * passes accumulate in the orders cv2's arm64 build uses (scalar left to right; SIMD right to left).
 */
export function resizeCubic(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const tx = cubicTable(sw, dw);
  const ty = cubicTable(sh, dh);
  // Horizontal pass on every source row (cv2 only computes the rows it needs; the values are the same).
  const rows = new Float32Array(sh * dw);
  for (let y = 0; y < sh; y++) {
    const s = y * sw;
    for (let x = 0; x < dw; x++) {
      const j = x * 4;
      let v = f32(src[s + tx.idx[j]] * tx.w[j]);
      v = fma(src[s + tx.idx[j + 1]], tx.w[j + 1], v);
      v = fma(src[s + tx.idx[j + 2]], tx.w[j + 2], v);
      rows[y * dw + x] = fma(src[s + tx.idx[j + 3]], tx.w[j + 3], v);
    }
  }
  const out = new Float32Array(dw * dh);
  for (let y = 0; y < dh; y++) {
    const j = y * 4;
    const r0 = ty.idx[j] * dw;
    const r1 = ty.idx[j + 1] * dw;
    const r2 = ty.idx[j + 2] * dw;
    const r3 = ty.idx[j + 3] * dw;
    const [b0, b1, b2, b3] = [ty.w[j], ty.w[j + 1], ty.w[j + 2], ty.w[j + 3]];
    for (let x = 0; x < dw; x++) {
      let v = f32(rows[r3 + x] * b3);
      v = fma(rows[r2 + x], b2, v);
      v = fma(rows[r1 + x], b1, v);
      out[y * dw + x] = fma(rows[r0 + x], b0, v);
    }
  }
  return out;
}

interface AreaTable {
  dst: Int32Array;
  src: Int32Array;
  w: Float32Array;
}

/**
 * cv2's computeResizeAreaTab: each output cell covers `scale` source pixels starting at dst * scale; partial pixels
 * at either end get their covered fraction, all weights divided by the cell width. Entries are in output order.
 */
function areaTable(src: number, dst: number): AreaTable {
  const scale = 1 / (dst / src);
  const di: number[] = [];
  const si: number[] = [];
  const w: number[] = [];
  const add = (d: number, s: number, weight: number) => {
    di.push(d);
    si.push(s);
    w.push(weight);
  };
  for (let d = 0; d < dst; d++) {
    const fs1 = d * scale;
    const fs2 = fs1 + scale;
    const cell = Math.min(scale, src - fs1);
    const s2 = Math.min(Math.floor(fs2), src - 1);
    const s1 = Math.min(Math.ceil(fs1), s2);
    if (s1 - fs1 > 1e-3) add(d, s1 - 1, (s1 - fs1) / cell);
    for (let s = s1; s < s2; s++) add(d, s, 1 / cell);
    if (fs2 - s2 > 1e-3) add(d, s2, Math.min(fs2 - s2, 1, cell) / cell);
  }
  return { dst: Int32Array.from(di), src: Int32Array.from(si), w: Float32Array.from(w) };
}

/**
 * cv2.resize(src, (dw, dh), interpolation=INTER_AREA) for a downscale at a non-integer ratio (cv2's general area
 * path; an integer ratio takes cv2's "fast" path, which sums in another order and is not ported). Per weighted
 * source row: a weighted horizontal sum into `buf`, then `sum += beta * buf` into the current output row.
 */
export function resizeArea(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  if (dw > sw || dh > sh || (sw % dw === 0 && sh % dh === 0)) {
    throw new Error('resizeArea: only downscales at a non-integer ratio are ported');
  }
  const tx = areaTable(sw, dw);
  const ty = areaTable(sh, dh);
  const out = new Float32Array(dw * dh);
  const buf = new Float32Array(dw);
  const sum = new Float32Array(dw);
  let prev = ty.dst[0];
  for (let j = 0; j < ty.dst.length; j++) {
    const beta = ty.w[j];
    const s = ty.src[j] * sw;
    buf.fill(0);
    for (let k = 0; k < tx.dst.length; k++)
      buf[tx.dst[k]] = f32(buf[tx.dst[k]] + f32(src[s + tx.src[k]] * tx.w[k]));
    if (ty.dst[j] !== prev) {
      out.set(sum, prev * dw);
      for (let x = 0; x < dw; x++) sum[x] = f32(beta * buf[x]);
      prev = ty.dst[j];
    } else {
      for (let x = 0; x < dw; x++) sum[x] = f32(sum[x] + f32(beta * buf[x]));
    }
  }
  out.set(sum, prev * dw);
  return out;
}
