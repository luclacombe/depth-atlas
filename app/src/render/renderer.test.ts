// The renderer's GL-free parts: uniform dispatch (incl. array uniforms) and the fixed texture units.
import { describe, expect, it } from 'vitest';
import { applyUniform, UNITS } from './renderer';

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
