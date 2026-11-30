import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { decodeF16, loadFixtureOutputs } from './fixtures';
import { REF_SIZE } from './signals';

const halves = (bits: number[]) => new Uint16Array(bits).buffer;

describe('decodeF16', () => {
  it('decodes normals, subnormals, signed zero and infinities', () => {
    const got = decodeF16(halves([0x3c00, 0xc000, 0x7bff, 0x0001, 0x8000, 0x3555, 0x7c00, 0xfc00]));
    expect(Array.from(got)).toEqual([1, -2, 65504, 2 ** -24, -0, 0.333251953125, Infinity, -Infinity]);
    expect(decodeF16(halves([0x7e00]))[0]).toBeNaN();
  });

  const F16 = (globalThis as { Float16Array?: new (b: ArrayBuffer) => ArrayLike<number> }).Float16Array;
  it.skipIf(!F16)('agrees with Float16Array on every bit pattern', () => {
    const buf = halves(Array.from({ length: 65536 }, (_, i) => i));
    const want = Float32Array.from(new F16!(buf));
    expect(decodeF16(buf)).toEqual(want);
  });
});

describe('loadFixtureOutputs', () => {
  // fixtureUrl() gives /fixtures/<name>/<file> (BASE_URL '/'): serve app/fixtures/ from disk.
  beforeAll(() => {
    vi.stubGlobal(
      'fetch',
      async (url: string) => new Response(readFileSync(new URL(`../..${url}`, import.meta.url))),
    );
  });
  afterAll(() => vi.unstubAllGlobals());

  it.each([
    ['a', ['depth', 'mask-person', 'edges', 'features']],
    ['c', ['depth', 'mask-person', 'mask-object', 'edges', 'features']],
  ])('%s: decodes every output its meta lists', async (name, tasks) => {
    const out = await loadFixtureOutputs(name);
    expect(Object.keys(out).sort()).toEqual([...tasks].sort());
    const maps = (['depth', 'mask-person', 'mask-object', 'edges'] as const).filter((t) => tasks.includes(t));
    for (const t of maps) {
      const a = out[t]!;
      expect(a.length).toBe(REF_SIZE * REF_SIZE);
      expect(a.every((v) => v >= 0 && v <= 1)).toBe(true);
    }
    const f = out.features!;
    expect([f.grid, f.dims, f.data.length]).toEqual([37, 384, 37 * 37 * 384]);
    expect(f.data.every(Number.isFinite)).toBe(true);
  });
});
