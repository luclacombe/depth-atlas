// CLAHE port vs cv2 (vectors from explore/appref/vectors_fourier.py).
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadVectors } from '../../../tests/unit/vectors';
import { clahe16 } from './clahe';

const c = loadVectors(resolve(import.meta.dirname, '../testdata/fields'), 'clahe');
const inputs = c.inputs as { name: string; n: number; clip: number; tiles: number }[];

describe('clahe16 vs cv2', () => {
  it.each(inputs)('$name ($n px, $tiles tiles, clip $clip) is bit-exact', ({ name, n, clip, tiles }) => {
    const out = clahe16(Uint16Array.from(c.arrays[`${name}In`]), n, clip, tiles);
    expect(Array.from(out)).toEqual(Array.from(c.arrays[`${name}Out`]));
  });

  it('the 16-bit clip limit is at least 1 (clip 2.0 at 1024 would truncate to 0)', () => {
    // 128 px tiles: int(2.0 * 16384 / 65536) = 0 is raised to 1, so clip 2.0 and 2.5 give the same result
    const n = 1024;
    const src = new Uint16Array(n * n);
    for (let i = 0; i < src.length; i++) src[i] = ((i * 2654435761) >>> 24) * 200; // 256 levels: bins over 1
    const same = (a: Uint16Array, b: Uint16Array) => a.every((v, i) => v === b[i]);
    expect(same(clahe16(src, n, 2.0), clahe16(src, n, 2.5))).toBe(true);
    expect(same(clahe16(src, n, 2.0), clahe16(src, n, 0))).toBe(false);
  });

  it('rejects a size that is not a multiple of the tiles', () => {
    expect(() => clahe16(new Uint16Array(100), 10, 2)).toThrow(/multiple/);
  });
});
