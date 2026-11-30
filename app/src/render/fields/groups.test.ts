// Field groups relief, tone, fourier vs explore/appref/fourier.py (vectors from appref/vectors_fourier.py).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, it } from 'vitest';
import { loadVectors, maxAbsDiff } from '../../../tests/unit/vectors';
import { derive } from '../derive';
import { fourier, percentile } from './fourier';
import { relief, tone } from './relief';
import type { GroupFields, GroupTexture } from './types';

const DIR = resolve(import.meta.dirname, '../testdata/fields');
const FIXTURES = resolve(import.meta.dirname, '../../../fixtures');

/** Every output channel by the name the vectors use. */
function channels(f: GroupFields): Record<string, Float32Array> {
  const tex = [...relief(f, undefined), ...tone(f, undefined), ...fourier(f, undefined)];
  const get = (name: GroupTexture['name']) => tex.find((t) => t.name === name)!;
  const ch = (t: GroupTexture, k: number, j: number) => t.data.filter((_, i) => i % k === j);
  const [t, f0, f1] = [get('uTone'), get('uF0'), get('uF1')];
  return {
    relief: get('uRelief').data,
    tone: ch(t, 2, 0),
    toneBlur: ch(t, 2, 1),
    phaseLum: ch(f0, 4, 0),
    phaseEq: ch(f0, 4, 1),
    phaseNx: ch(f0, 4, 2),
    swap: ch(f0, 4, 3),
    bandLow: ch(f1, 4, 0),
    bandMid: ch(f1, 4, 1),
    bandHigh: ch(f1, 4, 2),
    unused: ch(f1, 4, 3),
  };
}

function inputsOf(name: string) {
  const c = loadVectors(DIR, name);
  const a = c.arrays;
  const f: GroupFields = { size: c.n as number, lum: a.lum, eq: a.eq, mask: a.mask, nx: a.nx, ds: a.ds };
  return { c, f };
}

const mae = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
};

describe('field groups vs appref (64 x 64 synthetic fields)', () => {
  const { c, f } = inputsOf('synthetic');
  const got = channels(f);
  it.each(Object.keys(got).filter((k) => k !== 'unused'))('%s', (k) => {
    expect(maxAbsDiff(got[k], c.arrays[k])).toBeLessThan(1e-6);
  });
  it('texture shapes', () => {
    const tex = [...relief(f, undefined), ...tone(f, undefined), ...fourier(f, undefined)];
    expect(tex.map((t) => [t.name, t.format, t.size, t.data.length])).toEqual([
      ['uRelief', 'R32F', 64, 64 * 64],
      ['uTone', 'RG32F', 64, 2 * 64 * 64],
      ['uF0', 'RGBA32F', 64, 4 * 64 * 64],
      ['uF1', 'RGBA32F', 64, 4 * 64 * 64],
    ]);
    expect(got.unused.every((v) => v === 0)).toBe(true);
  });
});

describe('flat fields: no NaN, zero divisors give 0', () => {
  const { c, f } = inputsOf('flat');
  const got = channels(f);
  it('matches the reference and is finite', () => {
    for (const [k, v] of Object.entries(got)) {
      expect(v.every(Number.isFinite), k).toBe(true);
      if (k !== 'unused') expect(maxAbsDiff(v, c.arrays[k]), k).toBeLessThan(1e-6);
    }
    // lum is constant: its phase image is 0 and its band-passes are the neutral 0.5
    expect(got.phaseLum.every((v) => v === 0)).toBe(true);
    expect(got.swap.every((v) => v === 0)).toBe(true);
    expect(got.bandMid.every((v) => v === 0.5)).toBe(true);
  });
});

describe('percentile by selection', () => {
  it('equals numpy linear interpolation on sorted data, with ties', () => {
    const a = Float64Array.from({ length: 1001 }, (_, i) => Math.floor(Math.sin(i * 12.9898) * 50));
    const s = a.slice().sort();
    for (const q of [0, 1, 2, 50, 99.5, 99.8, 100]) {
      const vi = (s.length - 1) * (q / 100);
      const lo = Math.floor(vi);
      const want = s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (vi - lo);
      expect(percentile(a, q)).toBeCloseTo(want, 12);
    }
  });
});

describe('field groups vs appref (fixture a, 1024 x 1024, 4096 sampled pixels)', () => {
  it('every channel has MAE < 1e-5', () => {
    const c = loadVectors(DIR, 'fixture_a');
    const png = PNG.sync.read(readFileSync(`${FIXTURES}/a/image.png`));
    const dBuf = readFileSync(`${FIXTURES}/a/depth.u16`);
    const mBuf = readFileSync(`${FIXTURES}/a/mask.u8`);
    const n = 1024;
    const depth = Float32Array.from({ length: n * n }, (_, i) => dBuf.readUInt16LE(2 * i) / 65535);
    const mask = Float32Array.from({ length: n * n }, (_, i) => mBuf[i] / 255);
    const f = derive({ size: n, image: new Uint8ClampedArray(png.data), depth, mask });
    const times: string[] = [];
    const timed = <T>(label: string, fn: () => T): T => {
      const t0 = performance.now();
      const r = fn();
      times.push(`${label} ${(performance.now() - t0).toFixed(0)} ms`);
      return r;
    };
    const [rel] = timed('relief', () => relief(f, undefined));
    const [ton] = timed('tone', () => tone(f, undefined));
    const [f0, f1] = timed('fourier', () => fourier(f, undefined));
    console.log(`field groups 1024 (node): ${times.join(', ')}`);
    const idx = c.arrays.index;
    const at = (t: GroupTexture, k: number, j: number) => Float32Array.from(idx, (i) => t.data[i * k + j]);
    const got: Record<string, Float32Array> = {
      relief: at(rel, 1, 0),
      tone: at(ton, 2, 0),
      toneBlur: at(ton, 2, 1),
      phaseLum: at(f0, 4, 0),
      phaseEq: at(f0, 4, 1),
      phaseNx: at(f0, 4, 2),
      swap: at(f0, 4, 3),
      bandLow: at(f1, 4, 0),
      bandMid: at(f1, 4, 1),
      bandHigh: at(f1, 4, 2),
    };
    const report = Object.entries(got).map(
      ([k, v]) =>
        `${k} mae ${mae(v, c.arrays[k]).toExponential(1)} max ${maxAbsDiff(v, c.arrays[k]).toExponential(1)}`,
    );
    console.log(report.join('\n'));
    for (const [k, v] of Object.entries(got)) expect(mae(v, c.arrays[k]), k).toBeLessThan(1e-5);
    // the CLAHE outputs are k / 65535 levels: exact, not just close
    for (const k of ['relief', 'tone']) expect(maxAbsDiff(got[k], c.arrays[k]), k).toBe(0);
  });
});
