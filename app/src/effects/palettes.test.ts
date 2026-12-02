// @vitest-environment node
// Palettes (docs/spec/looks.md §2.3) and the param factories that use them (§2.6).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isHex } from '@/core/color';
import { LOOKS } from './meta';
import { MAX_STOPS, PALETTES } from './palettes';
import { azParam, bgParam, bumpParam, elParam, hueParam, paletteParam, satParam } from './params-kit';

describe('PALETTES', () => {
  it('at most 8 stops each, positions increasing from 0 to 1, lowercase #rrggbb', () => {
    for (const [id, { label, stops }] of Object.entries(PALETTES)) {
      expect(label.trim(), id).not.toBe('');
      expect(stops.length, id).toBeGreaterThanOrEqual(2);
      expect(stops.length, id).toBeLessThanOrEqual(MAX_STOPS);
      expect(stops[0][0], id).toBe(0);
      expect(stops.at(-1)![0], id).toBe(1);
      for (let i = 1; i < stops.length; i++) expect(stops[i][0], id).toBeGreaterThan(stops[i - 1][0]);
      for (const [, c] of stops) expect(isHex(c) && c === c.toLowerCase(), `${id} ${c}`).toBe(true);
    }
  });

  it('match the Python twin (explore/appref/looks_common.py PALETTES)', () => {
    const src = readFileSync(new URL('../../../explore/appref/looks_common.py', import.meta.url), 'utf8');
    const body = src.slice(src.indexOf('PALETTES = {'), src.indexOf('\n}\n', src.indexOf('PALETTES = {')));
    const twin = Object.fromEntries(
      [...body.matchAll(/^ {4}"([\w-]+)": \[(.*)\],$/gm)].map(([, id, list]) => [
        id,
        [...list.matchAll(/\(([\d.]+), "(#[0-9a-f]{6})"\)/g)].map(([, pos, c]) => [Number(pos), c]),
      ]),
    );
    expect(twin).toEqual(Object.fromEntries(Object.entries(PALETTES).map(([id, p]) => [id, p.stops])));
  });
});

describe('palette selects', () => {
  it('every option of a `palette: true` select is a PALETTES id (engine.md §6.2)', () => {
    for (const look of LOOKS)
      for (const p of look.params)
        if (p.kind === 'select' && p.palette)
          for (const o of p.options) expect(PALETTES[o.value], `${look.id}.${p.id}=${o.value}`).toBeDefined();
  });
});

describe('param factories (looks.md §2.6)', () => {
  it('have the spec ranges and defaults', () => {
    expect(azParam(-144)).toMatchObject({
      id: 'az',
      kind: 'number',
      min: -180,
      max: 180,
      step: 1,
      default: -144,
    });
    expect(elParam(33)).toMatchObject({ id: 'el', kind: 'number', min: 5, max: 90, step: 1, default: 33 });
    expect(bumpParam()).toMatchObject({ id: 'bump', min: 0.25, max: 2, step: 0.05, default: 1 });
    expect(bgParam('#000000')).toMatchObject({
      id: 'bg',
      kind: 'color',
      default: '#000000',
      when: [{ subject: ['person', 'object'] }],
    });
    expect(hueParam()).toMatchObject({
      id: 'hue',
      min: 0,
      max: 359,
      step: 1,
      default: 0,
      unit: { short: '°' },
    });
    expect(satParam()).toMatchObject({ id: 'saturation', min: 0, max: 2, step: 0.05, default: 1 });
  });

  it('paletteParam: a select of palette ids, labelled from PALETTES, flagged for swatches', () => {
    expect(paletteParam(['terrain', 'sunset'], 'terrain')).toMatchObject({
      id: 'palette',
      kind: 'select',
      palette: true,
      default: 'terrain',
      options: [
        { value: 'terrain', label: 'Terrain' },
        { value: 'sunset', label: 'Sunset' },
      ],
    });
    expect(() => paletteParam(['nope'], 'nope')).toThrow(/nope/);
  });
});
