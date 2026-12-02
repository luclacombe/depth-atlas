// @vitest-environment node
// What parity cannot see in the shading family: chrome's sky ramps live in two places (the program's extras and
// the Python twin), and a wrong stop that few pixels reach would pass parity's MAE of 0.25. The two tables must match.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isHex } from '@/core/color';
import { MAX_STOPS } from '../palettes';
import { CHROME_SKIES } from './shading.gl';
import { CHROME } from './shading';

describe('chrome skies', () => {
  it('one environment per `sky` option, in order, with the stop counts the shader reads', () => {
    const sky = CHROME.params.find((p) => p.id === 'sky');
    expect(sky?.kind === 'select' ? sky.options.length : 0).toBe(CHROME_SKIES.length);
    for (const { sky, ground } of CHROME_SKIES) {
      expect(sky).toHaveLength(4);
      expect(ground).toHaveLength(3);
      for (const stops of [sky, ground]) {
        expect(stops.length).toBeLessThanOrEqual(MAX_STOPS);
        expect(stops[0][0]).toBe(0);
        expect(stops.at(-1)![0]).toBe(1);
        for (const [i, [pos, c]] of stops.entries()) {
          expect(isHex(c) && c === c.toLowerCase(), c).toBe(true);
          if (i > 0) expect(pos).toBeGreaterThan(stops[i - 1][0]);
        }
      }
    }
  });

  it('match the Python twin (explore/appref/looks_shading.py CHROME_SKIES)', () => {
    const src = readFileSync(new URL('../../../../explore/appref/looks_shading.py', import.meta.url), 'utf8');
    const body = src.slice(
      src.indexOf('CHROME_SKIES = {'),
      src.indexOf('\n}\n', src.indexOf('CHROME_SKIES = {')),
    );
    const stops = (list: string) =>
      [...list.matchAll(/\(([\d.]+), "(#[0-9a-f]{6})"\)/g)].map(([, pos, c]) => [Number(pos), c]);
    const twin = [...body.matchAll(/"(\w+)": dict\(\s*sky=\[(.*?)\],\s*ground=\[(.*?)\]\)/gs)].map(
      ([, id, sky, ground]) => ({ id, sky: stops(sky), ground: stops(ground) }),
    );
    const options = CHROME.params.find((p) => p.id === 'sky');
    const ids = options?.kind === 'select' ? options.options.map((o) => o.value) : [];
    expect(twin.map((t) => t.id)).toEqual(ids);
    expect(twin.map(({ sky, ground }) => ({ sky, ground }))).toEqual(CHROME_SKIES);
  });
});
