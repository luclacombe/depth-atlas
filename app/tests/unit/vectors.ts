// Loads test vectors written by tools/export_test_vectors.py: <case>.json manifest + <case>.f32 arrays.
import { readFileSync } from 'node:fs';

export interface VectorCase {
  [key: string]: unknown;
  arrays: Record<string, Float32Array>;
}

export function loadVectors(dir: string, name: string): VectorCase {
  const meta = JSON.parse(readFileSync(`${dir}/${name}.json`, 'utf8')) as {
    arrays: { name: string; length: number }[];
  } & Record<string, unknown>;
  const buf = readFileSync(`${dir}/${name}.f32`);
  const all = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
  const arrays: Record<string, Float32Array> = {};
  let o = 0;
  for (const a of meta.arrays) {
    arrays[a.name] = all.subarray(o, o + a.length);
    o += a.length;
  }
  return { ...meta, arrays };
}

export function maxAbsDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) throw new Error(`length ${a.length} != ${b.length}`);
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}
