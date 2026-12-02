// Print family programs (docs/spec/looks.md §3.4): lookProgram per look, uniforms by the rule (effects/program-kit.ts).
import ditherSrc from '../shaders/dither.frag.glsl?raw';
import inkSrc from '../shaders/ink.frag.glsl?raw';
import inkTopoSrc from '../shaders/ink-topo.frag.glsl?raw';
import { lookProgram, type EffectProgram } from '../program-kit';
import { DITHER, INK, INK_TOPO } from './print';

export const PRINT_PROGRAMS: EffectProgram[] = [
  lookProgram(DITHER, ditherSrc),
  lookProgram(INK, inkSrc),
  lookProgram(INK_TOPO, inkTopoSrc),
];
