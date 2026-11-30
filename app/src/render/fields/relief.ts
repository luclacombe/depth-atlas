// Field group `relief` (engine.md 4.2). Port of explore/appref/fourier.py.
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
