import { describe, expect, it } from 'vitest';
import type { Param, ParamValue } from '@/core/effects';
import { isActive, resolveParams } from '@/core/params';
import type { Params } from '@/core/renderer';
import commonSrc from './shaders/common.glsl?raw';
import { BANDS, DEPTH, LOOKS, MOIRE, TOPO } from './meta';
import { LOOK_LIB, SAMPLERS } from './program-kit';
import {
  cosSin,
  EffectNotImplemented,
  fragmentSource,
  isImplemented,
  PROGRAMS,
  shaderInputs,
} from './programs';
import patternSrc from './shaders/lib/pattern.glsl?raw';

/** The four looks v0 shipped. */
const V0_LOOKS = [DEPTH, MOIRE, BANDS, TOPO];
const V0 = new Set(V0_LOOKS.map((e) => e.id));

/** Uniform names declared in GLSL: `uniform [precision] type name[n], name2;` at the start of a line. */
const declared = (src: string) =>
  [...src.matchAll(/^uniform\s+([^;]+);/gm)].flatMap((m) =>
    m[1].split(',').map((d) =>
      d
        .trim()
        .replace(/\s*\[\d+\]$/, '')
        .split(/\s+/)
        .at(-1)!,
    ),
  );

/** A valid value for the param that differs from `v`. */
function other(p: Param, v: ParamValue): ParamValue {
  switch (p.kind) {
    case 'number': {
      // The grid value nearest the middle, else min: not max, since an angle's max (az 180) is its min (-180).
      const mid = p.min + Math.round((p.max - p.min) / 2 / p.step) * p.step;
      return v === mid ? p.min : mid;
    }
    case 'color':
      return v === '#123456' ? '#654321' : '#123456';
    case 'select':
      return p.options.find((o) => o.value !== v)!.value;
    case 'boolean':
      return !v;
  }
}

const inputs = (effect: (typeof LOOKS)[number], params: Params) =>
  JSON.stringify(shaderInputs(effect.id, params));

describe('shader inputs', () => {
  it('every look has exactly one program, and every program a look', () => {
    expect(Object.keys(PROGRAMS).sort()).toEqual(LOOKS.map((l) => l.id).sort());
    for (const info of LOOKS) expect(PROGRAMS[info.id].info).toBe(info);
  });

  for (const info of LOOKS)
    for (const preset of info.presets) {
      const params = resolveParams(info, preset.id);
      it(`${info.id}/${preset.id}: params that do not apply (when) never change the shader inputs`, () => {
        const base = inputs(info, params);
        for (const p of info.params.filter((q) => !isActive(info, q, params)))
          expect(inputs(info, { ...params, [p.id]: other(p, params[p.id]) }), p.id).toBe(base);
      });
      it(`${info.id}/${preset.id}: every param that applies is wired to the shader`, () => {
        const base = inputs(info, params);
        for (const p of info.params.filter((q) => isActive(info, q, params)))
          expect(inputs(info, { ...params, [p.id]: other(p, params[p.id]) }), p.id).not.toBe(base);
      });
    }

  it('the uniform parser reads every name of a declaration, arrays included', () => {
    expect(
      declared('uniform highp sampler2D uT0;\nuniform vec4 uRamp[8];\nuniform vec3 a, b[2] ;\n'),
    ).toEqual(['uT0', 'uRamp', 'a', 'b']);
  });

  it('every uniform a program sets is declared in its GLSL, used, and every declared one is set', () => {
    expect(declared(commonSrc)).toEqual(['uT0', 'uT1', 'uT2']);
    expect(declared(LOOK_LIB)).toEqual(['uT3']);
    // samplers are bound by the renderer by name, not set as uniforms
    const own = (src: string) => declared(src).filter((u) => !SAMPLERS.includes(u));
    for (const info of LOOKS)
      for (const preset of info.presets) {
        const { variant, uniforms } = shaderInputs(info.id, resolveParams(info, preset.id));
        // declared but never read: the compiler drops it and its param silently does nothing
        for (const u of own(variant.fragment))
          expect(
            variant.fragment.match(new RegExp(`\\b${u}\\b`, 'g'))!.length,
            `${info.id}: ${u} unused`,
          ).toBeGreaterThan(1);
        expect(Object.keys(uniforms).sort(), `${info.id}/${preset.id}`).toEqual(own(variant.fragment).sort());
      }
  });

  it('looks after v0: one program each, no defines, the shared GLSL first', () => {
    for (const info of LOOKS.filter((l) => !V0.has(l.id)))
      for (const preset of info.presets) {
        const { variant } = shaderInputs(info.id, resolveParams(info, preset.id));
        expect(variant.key, `${info.id}/${preset.id}`).toBe(info.id);
        expect(variant.defines).toEqual({});
        expect(variant.fragment.startsWith(LOOK_LIB)).toBe(true);
      }
  });

  it('one program per (effect, style): exactly one style define is 1', () => {
    for (const info of LOOKS)
      for (const preset of info.presets) {
        const { variant } = shaderInputs(info.id, resolveParams(info, preset.id));
        const on = Object.entries(variant.defines).filter(([, v]) => v === 1);
        expect(on.length, `${info.id}/${preset.id}`).toBeLessThanOrEqual(1);
        const src = fragmentSource(variant, 1024);
        expect(src.startsWith('#version 300 es\n')).toBe(true);
        expect(src).toContain('#define N 1024');
      }
    const moire = V0_LOOKS.find((e) => e.id === 'moire')!;
    const dots = shaderInputs('moire', resolveParams(moire, 'dots')).variant;
    expect(dots.key).toBe('moire:dots');
    expect(dots.defines).toEqual({
      STYLE_CLASSIC: 0,
      STYLE_RADIAL: 0,
      STYLE_RGB: 0,
      STYLE_DOTS: 1,
      STYLE_WOVEN: 0,
      STYLE_FRINGES: 0,
    });
    const topo = V0_LOOKS.find((e) => e.id === 'topo')!;
    expect(shaderInputs('topo', resolveParams(topo, 'mono')).variant.defines).toEqual({
      INK_TWO_TONE: 1,
      INK_RAMP: 0,
    });
  });

  it('unknown styles and colour counts are not implemented', () => {
    const moire = V0_LOOKS.find((e) => e.id === 'moire')!;
    const bands = V0_LOOKS.find((e) => e.id === 'bands')!;
    const bad = { ...resolveParams(moire), style: 'nope' };
    expect(() => shaderInputs('moire', bad)).toThrow(EffectNotImplemented);
    expect(isImplemented('moire', bad)).toBe(false);
    expect(isImplemented('bands', { ...resolveParams(bands), k: '5' })).toBe(false);
    expect(isImplemented('nope', {})).toBe(false);
    for (const info of LOOKS)
      for (const preset of info.presets)
        expect(isImplemented(info.id, resolveParams(info, preset.id))).toBe(true);
  });

  it('missing params fall back to their defaults', () => {
    const moire = V0_LOOKS.find((e) => e.id === 'moire')!;
    expect(JSON.stringify(shaderInputs('moire', {}))).toBe(
      JSON.stringify(shaderInputs('moire', resolveParams(moire))),
    );
  });

  it('grating cos / sin are exact where they are a multiple of 1/2 (as appref.render.cos_sin)', () => {
    expect(cosSin(0)).toEqual([1, 0]);
    expect(cosSin(90)).toEqual([0, 1]);
    expect(cosSin(-90)).toEqual([0, -1]);
    expect(Object.is(cosSin(90)[0], 0)).toBe(true); // +0, not -0
    expect(Math.sin(Math.PI / 6)).not.toBe(0.5); // what the snap is for
    expect(cosSin(30)).toEqual([Math.cos(Math.PI / 6), 0.5]);
    expect(cosSin(-60)).toEqual([0.5, -Math.sin(Math.PI / 3)]);
    expect(cosSin(45)).toEqual([Math.cos(Math.PI / 4), Math.sin(Math.PI / 4)]);
    const moire = V0_LOOKS.find((e) => e.id === 'moire')!;
    const u = shaderInputs('moire', { ...resolveParams(moire), angle: 90 }).uniforms;
    expect([u.uCosA, u.uSinA]).toEqual([0, 1]);
  });
});

describe('shared GLSL (shaders/lib)', () => {
  it("BAYER8 is the lab's bayer(8): b -> [[4b, 4b + 2], [4b + 3, 4b + 1]], row-major [Y][X]", () => {
    let b = [[0]];
    while (b.length < 8)
      b = [
        ...b.map((row) => [...row.map((v) => 4 * v), ...row.map((v) => 4 * v + 2)]),
        ...b.map((row) => [...row.map((v) => 4 * v + 3), ...row.map((v) => 4 * v + 1)]),
      ];
    const table = /int\[64\]\(([^)]*)\)/.exec(patternSrc)![1].split(',').map(Number);
    expect(table).toEqual(b.flat());
  });
});
