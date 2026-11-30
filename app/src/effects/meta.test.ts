import { describe, expect, it } from 'vitest';
import { isHex } from '@/core/color';
import { resolveParams, snapToStep } from '@/core/params';
import { EFFECTS } from './meta';

describe('EFFECTS metadata', () => {
  it('has the four families in tab order with 16 presets in total', () => {
    expect(EFFECTS.map((e) => e.id)).toEqual(['depth', 'moire', 'bands', 'topo']);
    expect(EFFECTS.map((e) => e.presets.map((p) => p.id))).toEqual([
      ['sunset', 'subject', 'raw'],
      ['sunset', 'mono', 'accent', 'radial', 'rgb', 'dots', 'woven'],
      ['muted', 'butter_brick', 'sunset_cycle', 'coral'],
      ['mono', 'accent'],
    ]);
  });

  for (const info of EFFECTS) {
    describe(info.id, () => {
      it('presets[0] is the default look with params {}', () => {
        expect(info.presets[0].params).toEqual({});
      });
      it('param ids are unique and defaults are valid', () => {
        const ids = info.params.map((p) => p.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const p of info.params) {
          if (p.kind === 'number') {
            expect(p.min).toBeLessThan(p.max);
            expect(p.step).toBeGreaterThan(0);
            expect(p.default).toBeGreaterThanOrEqual(p.min);
            expect(p.default).toBeLessThanOrEqual(p.max);
          }
          if (p.kind === 'color')
            expect(isHex(p.default) && p.default === p.default.toLowerCase()).toBe(true);
          if (p.kind === 'select') expect(p.options.map((o) => o.value)).toContain(p.default);
        }
      });
      it('`when` conditions refer to a select param declared earlier, and to its options', () => {
        // declared earlier: effectiveParams resolves controllers in one pass, in declaration order
        info.params.forEach((p, i) => {
          for (const c of p.when ?? []) {
            const ctl = info.params.slice(0, i).find((q) => q.id === c.param);
            expect(ctl?.kind, `${p.id} <- ${c.param}`).toBe('select');
            if (ctl?.kind !== 'select') continue;
            expect(c.in.length).toBeGreaterThan(0);
            for (const v of c.in) expect(ctl.options.map((o) => o.value)).toContain(v);
          }
        });
      });
      it('every number default, preset value and max sits on its step grid', () => {
        const off: string[] = [];
        for (const p of info.params) {
          if (p.kind !== 'number') continue;
          const values: [string, unknown][] = [
            ['default', p.default],
            ['max', p.max],
            ...info.presets.map((pr): [string, unknown] => [pr.id, pr.params[p.id]]),
          ];
          for (const [where, v] of values)
            if (typeof v === 'number' && snapToStep(p, v) !== v) off.push(`${p.id} ${where} = ${v}`);
        }
        expect(off).toEqual([]);
      });
      it('presets only set known params to valid, non-default values', () => {
        for (const preset of info.presets) {
          const resolved = resolveParams(info, preset.id);
          for (const [key, value] of Object.entries(preset.params)) {
            expect(info.params.map((p) => p.id)).toContain(key);
            expect(resolved[key]).toBe(value); // survived validation unchanged
          }
        }
      });
    });
  }

  it('moiré presets match the spec table (effects.md §4.2)', () => {
    const m = EFFECTS[1];
    const r = (id: string) => resolveParams(m, id);
    expect(r('sunset')).toMatchObject({
      style: 'classic',
      inkMode: 'ramp',
      ink0: '#c2366e',
      ink1: '#ff8a3d',
      ink2: '#ffe6c2',
      inkMid: 0.5,
      lambda: 5,
      Ks: 11,
      kd: 0.12,
      Kb: 6,
      tilt: 0.015,
      angle: 0,
      bgDim: 0.35,
      bg: '#0d1117',
    });
    expect(r('mono')).toMatchObject({ style: 'classic', inkMode: 'solid', ink0: '#e6edf3' });
    expect(r('accent')).toMatchObject({ ink0: '#58a6ff', ink1: '#bc8cff', ink2: '#f778ba', inkMid: 0.55 });
    expect(r('radial')).toMatchObject({ style: 'radial', ink0: '#f6d77a', ink1: '#fbe6ae', ink2: '#fff5e1' });
    expect(r('dots')).toMatchObject({ style: 'dots', inkMode: 'solid', ink0: '#f0883e', lambda: 7 });
    expect(r('woven')).toMatchObject({ style: 'woven', ink0: '#f6d77a', ink1: '#58a6ff', lambda: 6 });
  });

  it('bands and topo presets match the spec tables (effects.md §4.3-4.4)', () => {
    const b = EFFECTS[2];
    expect(resolveParams(b, 'muted')).toMatchObject({
      n: 60,
      k: '3',
      c1: '#d6be88',
      c2: '#9a4e3c',
      c3: '#0d1117',
      bg: '#0d1117',
      bgInk: '#8f5240',
      bgAlpha: 0.8,
    });
    expect(resolveParams(b, 'sunset_cycle')).toMatchObject({ n: 64, k: '4', c4: '#ffe6c2', bgAlpha: 0.45 });
    expect(resolveParams(b, 'coral')).toMatchObject({ k: '2', c1: '#ff6f59', c2: '#0d1117' });
    const t = EFFECTS[3];
    expect(resolveParams(t, 'mono')).toMatchObject({
      inkMode: 'two-tone',
      majorInk: '#e6edf3',
      minorInk: '#7d8590',
      bgInk: '#7d8590',
      bgAlpha: 0.5,
    });
    expect(resolveParams(t, 'accent')).toMatchObject({
      inkMode: 'ramp',
      minor: 0.6,
      gain: 1.05,
      bgAlpha: 0.45,
    });
  });
});
