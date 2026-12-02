// Look -> shader program: which GLSL variant to compile and which uniforms to set for a Params object.
// Internal to effects/ + render/ (not a core contract). docs/spec/effects.md §2-4, looks.md §2.5.
// An index, like meta.ts: each family's programs live in effects/families/<family>.gl.ts, built with the kit in
// effects/program-kit.ts.
import type { EffectInfo, LookId } from '@/core/effects';
import { effectiveParams } from '@/core/params';
import type { Params } from '@/core/renderer';
import { DEPTH_PROGRAMS } from './families/depth.gl';
import { FEATURES_PROGRAMS } from './families/features.gl';
import { FOURIER_PROGRAMS } from './families/fourier.gl';
import { LINES_PROGRAMS } from './families/lines.gl';
import { PRINT_PROGRAMS } from './families/print.gl';
import { SHADING_PROGRAMS } from './families/shading.gl';
import { EffectNotImplemented, type EffectProgram, type ProgramVariant } from './program-kit';
import commonSrc from './shaders/common.glsl?raw';

export {
  cosSin,
  EffectNotImplemented,
  type EffectProgram,
  type ProgramVariant,
  type UniformValue,
} from './program-kit';

/** Every look's program, by look id. */
export const PROGRAMS: Record<LookId, EffectProgram> = Object.fromEntries(
  [
    ...DEPTH_PROGRAMS,
    ...LINES_PROGRAMS,
    ...SHADING_PROGRAMS,
    ...PRINT_PROGRAMS,
    ...FEATURES_PROGRAMS,
    ...FOURIER_PROGRAMS,
  ].map((p) => [p.info.id, p]),
);

export function programFor(look: LookId): EffectProgram {
  const prog = PROGRAMS[look];
  if (!prog) throw new EffectNotImplemented(`look "${look}" has no shader`);
  return prog;
}

/**
 * Params as the shader sees them (`when`, effects.md §4): a param that does not apply under the current params
 * (e.g. `angle` for any moiré style but classic, `c4` with 3 colours, moiré `ink2` with solid ink) is replaced by
 * its default, so it can never change the picture, whatever the URL or the UI holds. Missing params get their
 * defaults too. This is core's `effectiveParams`: the UI hides exactly what the shader ignores.
 */
export function shaderParams(info: EffectInfo, params: Params): Params {
  return effectiveParams(info, params);
}

/** Everything the renderer needs for one draw: the program variant and its uniform values. */
export function shaderInputs(look: LookId, params: Params) {
  const prog = programFor(look);
  const p = shaderParams(prog.info, params);
  return { variant: prog.variant(p), uniforms: prog.uniforms(p) };
}

/** True if the renderer can draw this look + params. */
export function isImplemented(look: LookId, params: Params): boolean {
  try {
    shaderInputs(look, params);
    return true;
  } catch {
    return false;
  }
}

/** Full fragment source: header, defines, shared code, look body (for looks after v0: shaders/lib/ + shader). */
export function fragmentSource(v: ProgramVariant, size: number): string {
  const defines = Object.entries({ N: size, ...v.defines })
    .map(([k, val]) => `#define ${k} ${val}`)
    .join('\n');
  return [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'precision highp sampler2D;',
    defines,
    commonSrc,
    v.fragment,
  ].join('\n');
}
