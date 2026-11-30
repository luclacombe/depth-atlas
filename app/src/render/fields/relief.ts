// Field groups `relief` and `tone` (engine.md 4.2), the two CLAHE fields. Port of explore/appref/fourier.py.
import { blur, std, TINY } from '../derive';
import { clahe16 } from './clahe';
import type { GroupFn } from './types';

const RELIEF_K = 0.08;

/**
 * lab relief_depth (round2.py), simplified: the detail is the high-pass of ds itself (the lab integrates normals
 * derived from that same depth), d = clip(eq + 0.08 det / std(det over the subject)), then CLAHE clip 2.5.
 */
export const relief: GroupFn<'relief'> = (f) => {
  const n = f.size;
  const ds = Float64Array.from(f.ds);
  const low = blur(ds, n, 10);
  const det = new Float64Array(n * n);
  let k = 0;
  for (let i = 0; i < det.length; i++) {
    det[i] = ds[i] - low[i];
    if (f.mask[i] > 0.5) k++;
  }
  const subject = new Float64Array(k);
  for (let i = 0, j = 0; i < det.length; i++) if (f.mask[i] > 0.5) subject[j++] = det[i];
  const sd = std(subject);
  const u16 = new Uint16Array(n * n);
  for (let i = 0; i < u16.length; i++) {
    const d = f.eq[i] + RELIEF_K * (Math.abs(sd) < TINY ? 0 : det[i] / sd);
    u16[i] = Math.trunc((d < 0 ? 0 : d > 1 ? 1 : d) * 65535); // truncation, as the lab's astype(uint16)
  }
  const c = clahe16(u16, n, 2.5);
  const data = new Float32Array(n * n);
  for (let i = 0; i < data.length; i++) data[i] = c[i] / 65535;
  return [{ name: 'uRelief', format: 'R32F', size: n, data }];
};

/**
 * lab _clahe01(gaussian_filter(lum, 1.0)) (round3.py, the engraving looks' lum01), float32 as the lab; CLAHE clip 2.0.
 * Second channel blur(tone, 1): the line duty of moire-engraved.
 */
export const tone: GroupFn<'tone'> = (f) => {
  const n = f.size;
  const lb = blur(f.lum, n, 1);
  const u16 = new Uint16Array(n * n);
  for (let i = 0; i < u16.length; i++) {
    const v = lb[i] < 0 ? 0 : lb[i] > 1 ? 1 : lb[i];
    u16[i] = Math.trunc(Math.fround(v * 65535)); // a float32 product in the lab
  }
  const c = clahe16(u16, n, 2.0);
  const t = new Float32Array(n * n);
  for (let i = 0; i < t.length; i++) t[i] = c[i] / 65535;
  const tb = blur(t, n, 1);
  const data = new Float32Array(2 * n * n);
  for (let i = 0; i < t.length; i++) {
    data[2 * i] = t[i];
    data[2 * i + 1] = tb[i];
  }
  return [{ name: 'uTone', format: 'RG32F', size: n, data }];
};
