// The renderer's GL-free parts: uniform dispatch (incl. array uniforms), the fixed texture units, and M8's field view
// table, FieldsMissing rule for compose and blend check.
import { describe, expect, it } from 'vitest';
import { FIELD_VIEWS, FieldsMissing } from '@/core/renderer';
import { applyUniform, checkBlend, missingFields, UNITS, VIEWS } from './renderer';

function fakeGl() {
  const calls: unknown[][] = [];
  const rec =
    (name: string) =>
    (...args: unknown[]) =>
      calls.push([name, ...args.slice(1)]);
  const gl = {
    uniform1i: rec('1i'),
    uniform1f: rec('1f'),
    uniform3f: rec('3f'),
    uniform4fv: (_: unknown, data: Float32Array) => calls.push(['4fv', Array.from(data)]),
  } as unknown as Parameters<typeof applyUniform>[0];
  return { gl, calls };
}
const loc = {} as WebGLUniformLocation;

describe('applyUniform', () => {
  it('maps each UniformValue to its call', () => {
    const { gl, calls } = fakeGl();
    applyUniform(gl, loc, 0.5);
    applyUniform(gl, loc, true);
    applyUniform(gl, loc, [1, 2, 3]);
    applyUniform(gl, loc, { int: 4 });
    applyUniform(gl, loc, { vec4: [0.1, 0.2, 0.3, 0, 1, 1, 1, 1] }); // a 2-stop palette (looks.md §2.3)
    expect(calls).toEqual([
      ['1f', 0.5],
      ['1i', 1],
      ['3f', 1, 2, 3],
      ['1i', 4],
      ['4fv', Array.from(new Float32Array([0.1, 0.2, 0.3, 0, 1, 1, 1, 1]))],
    ]);
  });
  it('rejects a vec4 array whose length is not a multiple of 4', () => {
    expect(() => applyUniform(fakeGl().gl, loc, { vec4: [1, 2, 3] })).toThrow(/3 values/);
  });
});

describe('texture units', () => {
  it('match the spec table (engine.md §4.3)', () => {
    expect(UNITS).toEqual({
      uT0: 0,
      uT1: 1,
      uT2: 2,
      uT3: 3,
      uRelief: 4,
      uEdges: 5,
      uF0: 6,
      uF1: 7,
      uD0: 8,
      uD1: 9,
      uBlocks: 10,
      uTone: 11,
    });
  });
});

describe('field views (engine.md §4.4)', () => {
  it('read the spec table: base views from T0 and T2, the others from their group', () => {
    expect(Object.keys(VIEWS)).toEqual([...FIELD_VIEWS]);
    const read = Object.fromEntries(
      Object.entries(VIEWS).map(([v, { tex, group, map, channel }]) => [v, [tex, group, map, channel]]),
    );
    expect(read).toEqual({
      depth: ['uT0', undefined, 'grey', 0],
      eq: ['uT0', undefined, 'grey', 1],
      mask: ['uT2', undefined, 'grey', 3],
      normals: ['uT2', undefined, 'normals', undefined],
      edges: ['uEdges', 'edges', 'grey', 0],
      dino: ['uD0', 'dino', 'rgb', undefined],
      spectrum: ['uF1', 'fourier', 'grey', 3],
    });
  });
});

describe('compose (engine.md §6.5)', () => {
  const looks = [
    { id: 'ink', fields: ['edges' as const] },
    { id: 'dino', fields: ['dino' as const, 'edges' as const] },
  ];
  it('FieldsMissing names the first look, A then B, with its missing groups', () => {
    expect(missingFields(looks, () => true)).toBeUndefined();
    expect(missingFields(looks, (g) => g === 'edges')).toEqual(new FieldsMissing('dino', ['dino']));
    const none = missingFields(looks, () => false)!;
    expect([none.look, none.groups]).toEqual(['ink', ['edges']]);
  });
  it('rejects a blend the compose pass does not know', () => {
    expect(() => checkBlend({ mode: 'chroma', where: 'all', mix: 0 })).not.toThrow();
    expect(() => checkBlend({ mode: 'over', where: 'background', mix: 1 })).not.toThrow();
    expect(() => checkBlend({ mode: 'screen' as 'over', where: 'all', mix: 1 })).toThrow(/mode/);
    expect(() => checkBlend({ mode: 'over', where: 'sky' as 'all', mix: 1 })).toThrow(/where/);
    for (const mix of [-0.1, 1.5, Number.NaN])
      expect(() => checkBlend({ mode: 'over', where: 'all', mix })).toThrow(/mix/);
  });
});
