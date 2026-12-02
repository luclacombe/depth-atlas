// Fourier family programs (docs/spec/looks.md §3.6): lookProgram per look, uniforms by the rule (effects/README.md).
import bandSrc from '../shaders/fourier-band.frag.glsl?raw';
import rgbSrc from '../shaders/fourier-rgb.frag.glsl?raw';
import swapSrc from '../shaders/fourier-swap.frag.glsl?raw';
import { lookProgram, type EffectProgram } from '../program-kit';
import { FOURIER_BAND, FOURIER_RGB, FOURIER_SWAP } from './fourier';

export const FOURIER_PROGRAMS: EffectProgram[] = [
  lookProgram(FOURIER_RGB, rgbSrc),
  lookProgram(FOURIER_SWAP, swapSrc),
  lookProgram(FOURIER_BAND, bandSrc),
];
