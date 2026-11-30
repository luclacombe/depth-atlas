// DINO field group (docs/spec/engine.md §4.2): DINOv2 patch features reduced to colour fields for the features
// looks (docs/spec/looks.md §3.5). Twin of explore/appref/dino.py; unit tests against its vectors.
//
// Recipe (lab: explore/m4_looks.py `dino_fields`, normalised as round2.py `dino_rgb`):
//   1. PCA over the subject's patches (area-resized mask > 0.5; all patches if fewer than 7) to 6 components.
//   2. Each component bicubic up to the field size, then guided-filtered with lum so colours follow image edges.
//   3. Each normalised by its p2..p98 over mask > 0.5 and clipped to 0..1.
import { percentile } from '@/core/numeric';
import { blur, TINY } from '../derive';
import { resizeArea, resizeCubic } from './resize';
import { makeGuide, guidedFilter } from './guided';
import { principalAxes } from './linalg';
import type { GroupFn, GroupTexture } from './types';

export const COMPONENTS = 6;
const GUIDE_R = 8;
const GUIDE_EPS = 1e-3;
/** dino-blocks grid. */
export const BLOCKS = 48;

export const dino: GroupFn<'dino'> = (f, feats) => {
  const n = f.size;
  const { grid: g, dims, data } = feats;
  // An fp16 overflow would otherwise turn every field to NaN without a word (numpy's eigh refuses it too).
  if (!data.every(Number.isFinite)) throw new Error('dino: features are not finite');

  // 1. PCA, then every patch projected onto the axes (float64, stored float32 as the lab's `astype`).
  const patchMask = resizeArea(f.mask, n, n, g, g);
  const sel = new Uint8Array(g * g);
  let count = 0;
  for (let i = 0; i < sel.length; i++) {
    sel[i] = patchMask[i] > 0.5 ? 1 : 0;
    count += sel[i];
  }
  if (count < COMPONENTS + 1) sel.fill(1);
  const { mean, axes } = principalAxes(data, dims, sel, COMPONENTS);
  const comps: Float32Array[] = [];
  for (let c = 0; c < COMPONENTS; c++) {
    const out = new Float32Array(g * g);
    const axis = axes.subarray(c * dims, (c + 1) * dims);
    for (let p = 0; p < g * g; p++) {
      let s = 0;
      for (let i = 0; i < dims; i++) s += (data[p * dims + i] - mean[i]) * axis[i];
      out[p] = s;
    }
    comps.push(out);
  }

  // 2. and 3.
  const subject = subjectPixels(f.mask);
  const guide = makeGuide(f.lum, n, GUIDE_R, GUIDE_EPS);
  const up = comps.map((c) => resizeCubic(c, g, g, n, n));
  const guided = up.map((u) => normalise(guidedFilter(guide, u), subject));
  const raw = up.slice(0, 3).map((u) => normalise(u, subject));

  const eqMask = new Float32Array(n * n);
  for (let i = 0; i < eqMask.length; i++) eqMask[i] = f.eq[i] * f.mask[i];
  const toBlocks = (a: Float32Array | Float64Array) =>
    resizeArea(a instanceof Float32Array ? a : Float32Array.from(a), n, n, BLOCKS, BLOCKS);

  return [
    texture('uD0', n, [guided[0], guided[1], guided[2], blur(guided[0], n, 2)]),
    texture('uD1', n, [raw[0], raw[1], raw[2], blur(eqMask, n, 1)]),
    texture('uBlocks', BLOCKS, [
      toBlocks(guided[3]),
      toBlocks(guided[4]),
      toBlocks(guided[5]),
      toBlocks(f.mask),
    ]),
  ];
};

function texture(name: GroupTexture['name'], size: number, channels: ArrayLike<number>[]): GroupTexture {
  const data = new Float32Array(size * size * 4);
  for (let c = 0; c < 4; c++) {
    const ch = channels[c];
    for (let i = 0; i < size * size; i++) data[i * 4 + c] = ch[i];
  }
  return { name, format: 'RGBA32F', size, data };
}

/** Indices where mask > 0.5 (every pixel if none: derive's subject fallback makes that unreachable in the app). */
function subjectPixels(mask: Float32Array): Int32Array {
  let k = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i] > 0.5) k++;
  if (k === 0) return Int32Array.from(mask, (_, i) => i);
  const idx = new Int32Array(k);
  for (let i = 0, j = 0; i < mask.length; i++) if (mask[i] > 0.5) idx[j++] = i;
  return idx;
}

/**
 * clip((c - p2) / (p98 - p2), 0, 1), percentiles over the subject pixels (the lab's `dino_rgb`). numpy returns the
 * percentiles of float32 data in float64, so the result is float64 (the topo channel blurs it before it is stored).
 */
function normalise(c: Float32Array, subject: Int32Array): Float64Array {
  const vals = Float32Array.from(subject, (i) => c[i]);
  const lo = percentile(vals, 2);
  const hi = percentile(vals, 98);
  const range = hi - lo;
  const out = new Float64Array(c.length);
  if (Math.abs(range) < TINY) return out;
  for (let i = 0; i < c.length; i++) out[i] = Math.min(Math.max((c[i] - lo) / range, 0), 1);
  return out;
}
