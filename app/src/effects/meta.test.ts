// @vitest-environment node
// The look metadata invariants (docs/spec/engine.md §6.3), for every look in LOOKS. The node environment is on
// purpose: the CLI imports meta.ts in Node, so this file must load without a DOM. Programs and goldens per look are
// checked in programs.test.ts and goldens.test.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { isHex } from '@/core/color';
import type { LookInfo } from '@/core/effects';
import { SUBJECT_MODES } from '@/core/engine';
import { defaultParams, isActive, resolveParams, snapToStep } from '@/core/params';
import type { FieldGroup, Params } from '@/core/renderer';
import { BANDS, DEPTH, FAMILIES, LOOKS, MOIRE, TOPO, isLookId } from './meta';

const V0 = ['depth', 'moire', 'bands', 'topo'];
const GROUPS = Object.keys({ relief: 1, tone: 1, fourier: 1, edges: 1, dino: 1 } satisfies Record<
  FieldGroup,
  1
>);

/** Every combination of the look's select values, over its defaults. */
function selectCombinations(info: LookInfo): Params[] {
  let combos: Params[] = [defaultParams(info)];
  for (const p of info.params)
    if (p.kind === 'select')
      combos = combos.flatMap((c) => p.options.map((o) => ({ ...c, [p.id]: o.value })));
  return combos;
}

/** Runtime (not type-only) imports of a source file, as written. */
function runtimeImports(file: URL): string[] {
  const src = readFileSync(file, 'utf8');
  return [...src.matchAll(/^(?:import|export)\s+(?!type\s)(?:[^;]*?\sfrom\s+)?'([^']+)'/gm)].map((m) => m[1]);
}

describe('LOOKS index', () => {
  it('ids are unique, and isLookId checks against them', () => {
    const ids = LOOKS.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(isLookId(id)).toBe(true);
    for (const id of ['nope', '', undefined, 3]) expect(isLookId(id)).toBe(false);
  });

  it('families are unique, and looks are grouped by family in FAMILIES order', () => {
    const fams = FAMILIES.map((f) => f.id);
    expect(new Set(fams).size).toBe(fams.length);
    const order = LOOKS.map((l) => fams.indexOf(l.family));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('the four looks v0 shipped keep their v0 presets (old links name them)', () => {
    const V0 = [DEPTH, MOIRE, BANDS, TOPO];
    expect(V0.map((e) => e.id)).toEqual(['depth', 'moire', 'bands', 'topo']);
    for (const e of V0) expect(LOOKS).toContain(e);
    expect(V0.map((e) => e.presets.map((p) => p.id))).toEqual([
      ['sunset', 'subject', 'raw'],
      ['sunset', 'mono', 'accent', 'radial', 'rgb', 'dots', 'woven', 'fringes', 'fringes-accent'],
      ['muted', 'butter_brick', 'sunset_cycle', 'coral'],
      ['mono', 'accent', 'sunset'],
    ]);
  });

  it('meta.ts, params.ts and what they import stay free of GLSL and packages (the CLI bundles them for Node)', () => {
    // Vitest transforms `?raw` GLSL even in the node environment, so only a walk of the imports catches one.
    // Packages are banned too, on purpose: this data has no reason to need one, and each would join the CLI bundle.
    const seen = new Set<string>();
    const queue = [new URL('./meta.ts', import.meta.url), new URL('../core/params.ts', import.meta.url)];
    const bad: string[] = [];
    for (let file = queue.pop(); file; file = queue.pop()) {
      if (seen.has(file.href)) continue;
      seen.add(file.href);
      for (const spec of runtimeImports(file)) {
        if (!/^(\.|@\/)/.test(spec) || /\.glsl|\?/.test(spec)) bad.push(`${file.pathname}: ${spec}`);
        else if (/^@\/(core|effects)\//.test(spec) || spec.startsWith('.'))
          queue.push(
            new URL(spec.replace(/^@\//, '../') + '.ts', spec.startsWith('.') ? file : import.meta.url),
          );
        else bad.push(`${file.pathname}: ${spec}`);
      }
    }
    expect(bad).toEqual([]);
    expect(seen.size).toBeGreaterThanOrEqual(10); // meta.ts, six families, params.ts, color.ts, engine.ts
  });
});

for (const info of LOOKS) {
  describe(info.id, () => {
    const param = (id: string) => info.params.find((p) => p.id === id);

    it('has at least two presets; presets[0] is the default look with params {}', () => {
      expect(info.presets.length).toBeGreaterThanOrEqual(2);
      expect(info.presets[0].params).toEqual({});
      const ids = info.presets.map((p) => p.id);
      expect(new Set(ids).size).toBe(ids.length);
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
        if (p.kind === 'color') expect(isHex(p.default) && p.default === p.default.toLowerCase()).toBe(true);
        if (p.kind === 'select') expect(p.options.map((o) => o.value)).toContain(p.default);
      }
    });

    it('`when` names a select declared earlier and its options, or subject modes', () => {
      // declared earlier: effectiveParams resolves controllers in one pass, in declaration order
      info.params.forEach((p, i) => {
        for (const c of p.when ?? []) {
          if ('subject' in c) {
            expect(c.subject.length).toBeGreaterThan(0);
            for (const m of c.subject) expect(SUBJECT_MODES).toContain(m);
            continue;
          }
          const ctl = info.params.slice(0, i).find((q) => q.id === c.param);
          expect(ctl?.kind, `${p.id} <- ${c.param}`).toBe('select');
          if (ctl?.kind !== 'select') continue;
          // The renderer resolves params in person mode; that draws the same picture in every mode only while
          // a mode-dependent param controls nothing.
          expect(
            ctl.when?.some((q) => 'subject' in q),
            `${c.param} depends on the mode`,
          ).not.toBe(true);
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

    it('presets only set known params to valid values', () => {
      for (const preset of info.presets) {
        const resolved = resolveParams(info, preset.id);
        for (const [key, value] of Object.entries(preset.params)) {
          expect(param(key), `${preset.id}.${key}`).toBeDefined();
          expect(resolved[key]).toBe(value); // survived validation unchanged
        }
      }
    });

    it('main names known params, at most 3 for looks after v0', () => {
      for (const id of info.main) expect(param(id), id).toBeDefined();
      expect(new Set(info.main).size).toBe(info.main.length);
      if (!V0.includes(info.id)) expect(info.main.length).toBeLessThanOrEqual(3);
    });

    it('for every select combination and subject mode, a main param is visible', () => {
      for (const combo of selectCombinations(info))
        for (const subject of SUBJECT_MODES) {
          const shown = info.main.filter((id) => isActive(info, param(id)!, combo, subject));
          expect(shown.length, `${JSON.stringify(combo)} in ${subject} mode`).toBeGreaterThan(0);
        }
    });

    it('has a known family and only known, distinct field groups', () => {
      expect(FAMILIES.map((f) => f.id)).toContain(info.family);
      for (const g of info.fields) expect(GROUPS).toContain(g);
      expect(new Set(info.fields).size).toBe(info.fields.length);
    });

    it('display text, where given, is non-empty: formula has one or two lines', () => {
      if (info.formula) {
        expect(info.formula.length).toBeGreaterThanOrEqual(1);
        expect(info.formula.length).toBeLessThanOrEqual(2);
        for (const line of info.formula) expect(line.trim()).not.toBe('');
      }
      for (const p of info.params)
        for (const text of [p.hint, p.symbol]) if (text !== undefined) expect(text.trim(), p.id).not.toBe('');
    });
  });
}

describe('v0 looks (docs/spec/looks.md §4)', () => {
  const look = (id: string) => LOOKS.find((l) => l.id === id)!;

  it('carry the v0 MAIN_PARAMS lists and need no field groups', () => {
    expect(Object.fromEntries(V0.map((id) => [id, look(id).main]))).toEqual({
      depth: ['style', 'palette', 'invert'],
      moire: ['style', 'lambda', 'ink0', 'ink1', 'Ks'],
      bands: ['n', 'k', 'c1', 'c2'],
      topo: ['inkMode', 'n', 'majorInk', 'minorInk', 'ink0', 'ink1'],
    });
    for (const id of V0) expect(look(id).fields).toEqual([]);
  });

  it('hide exactly the params that only colour the background in scene mode', () => {
    // Checked against the v0 shaders: with mask = 1, m15 = m08 = 1, so finish() never shows the background term
    // and moiré's dim is 1. Topo's bg stays: it is also the paper under the subject's lines.
    const hidden = (id: string) =>
      look(id)
        .params.filter((p) => p.when?.some((c) => 'subject' in c && !c.subject.includes('scene')))
        .map((p) => p.id);
    expect(Object.fromEntries(V0.map((id) => [id, hidden(id)]))).toEqual({
      depth: [],
      moire: ['bgDim'],
      bands: ['bg', 'bgInk', 'bgAlpha'],
      topo: ['bgInk', 'bgAlpha'],
    });
  });

  it('moiré presets match the spec table (effects.md §4.2)', () => {
    const r = (id: string) => resolveParams(look('moire'), id);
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
    const b = look('bands');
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
    const t = look('topo');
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
