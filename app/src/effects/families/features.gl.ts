// Features family programs (docs/spec/looks.md §3.5): one program per look, uniforms by the rule
// (effects/program-kit.ts), no extras.
import dinoBlocksSrc from '../shaders/dino-blocks.frag.glsl?raw';
import dinoClaySrc from '../shaders/dino-clay.frag.glsl?raw';
import dinoMoireSrc from '../shaders/dino-moire.frag.glsl?raw';
import dinoTextureSrc from '../shaders/dino-texture.frag.glsl?raw';
import dinoTopoSrc from '../shaders/dino-topo.frag.glsl?raw';
import dinoSrc from '../shaders/dino.frag.glsl?raw';
import { lookProgram, type EffectProgram } from '../program-kit';
import { DINO, DINO_BLOCKS, DINO_CLAY, DINO_MOIRE, DINO_TEXTURE, DINO_TOPO } from './features';

export const FEATURES_PROGRAMS: EffectProgram[] = [
  lookProgram(DINO, dinoSrc),
  lookProgram(DINO_TEXTURE, dinoTextureSrc),
  lookProgram(DINO_BLOCKS, dinoBlocksSrc),
  lookProgram(DINO_CLAY, dinoClaySrc),
  lookProgram(DINO_MOIRE, dinoMoireSrc),
  lookProgram(DINO_TOPO, dinoTopoSrc),
];
