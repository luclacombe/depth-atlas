// Lines family programs (docs/spec/looks.md §3.2; v0's three: docs/spec/effects.md §4.2-4.4). v0's looks keep
// their hand-written uniforms and style defines; looks after v0 use lookProgram (effects/program-kit.ts).
import bandsSrc from '../shaders/bands.frag.glsl?raw';
import moireEngravedSrc from '../shaders/moire-engraved.frag.glsl?raw';
import moireSrc from '../shaders/moire.frag.glsl?raw';
import terrainSrc from '../shaders/terrain.frag.glsl?raw';
import topoEngravingSrc from '../shaders/topo-engraving.frag.glsl?raw';
import topoSrc from '../shaders/topo.frag.glsl?raw';
import {
  col,
  cosSin,
  EffectNotImplemented,
  int,
  lookProgram,
  num,
  oneHot,
  str,
  type EffectProgram,
} from '../program-kit';
import { BANDS, MOIRE, MOIRE_ENGRAVED, TERRAIN, TOPO, TOPO_ENGRAVING } from './lines';

const MOIRE_STYLES = ['classic', 'radial', 'rgb', 'dots', 'woven', 'fringes'] as const;

const moire: EffectProgram = {
  info: MOIRE,
  variant(p) {
    const style = str(p, 'style');
    return {
      key: `moire:${style}`,
      fragment: moireSrc,
      defines: oneHot('STYLE', MOIRE_STYLES, style, 'moiré style'),
    };
  },
  uniforms(p) {
    const [c, s] = cosSin(num(p, 'angle'));
    return {
      uLambda: num(p, 'lambda'),
      uKs: num(p, 'Ks'),
      uKd: num(p, 'kd'),
      uKb: num(p, 'Kb'),
      uTilt: num(p, 'tilt'),
      uCosA: c,
      uSinA: s,
      uBgDim: num(p, 'bgDim'),
      uInkSolid: str(p, 'inkMode') === 'solid',
      uInk0: col(p, 'ink0'),
      uInk1: col(p, 'ink1'),
      uInk2: col(p, 'ink2'),
      uInkMid: num(p, 'inkMid'),
      uBg: col(p, 'bg'),
    };
  },
};

const bands: EffectProgram = {
  info: BANDS,
  variant: () => ({ key: 'bands', fragment: bandsSrc, defines: {} }),
  uniforms(p) {
    const k = Number(str(p, 'k'));
    if (![2, 3, 4].includes(k)) throw new EffectNotImplemented(`bands with k = ${str(p, 'k')} colours`);
    return {
      uN: num(p, 'n'),
      uK: int(k),
      uC1: col(p, 'c1'),
      uC2: col(p, 'c2'),
      uC3: col(p, 'c3'),
      uC4: col(p, 'c4'),
      uForm: num(p, 'form'),
      uBg: col(p, 'bg'),
      uBgInk: col(p, 'bgInk'),
      uBgAlpha: num(p, 'bgAlpha'),
    };
  },
};

const topo: EffectProgram = {
  info: TOPO,
  variant(p) {
    const mode = str(p, 'inkMode');
    return {
      key: `topo:${mode}`,
      fragment: topoSrc,
      defines: oneHot('INK', ['two-tone', 'ramp'], mode, 'topo ink'),
    };
  },
  uniforms(p) {
    return {
      uN: num(p, 'n'),
      uWidth: num(p, 'width'),
      uMinorWidth: num(p, 'minorWidth'),
      uMajorEvery: int(num(p, 'majorEvery')),
      uMinor: num(p, 'minor'),
      uSteep: num(p, 'steep'),
      uGain: num(p, 'gain'),
      uMajorInk: col(p, 'majorInk'),
      uMinorInk: col(p, 'minorInk'),
      uInk0: col(p, 'ink0'),
      uInk1: col(p, 'ink1'),
      uInk2: col(p, 'ink2'),
      uInkMid: num(p, 'inkMid'),
      uBg: col(p, 'bg'),
      uBgInk: col(p, 'bgInk'),
      uBgAlpha: num(p, 'bgAlpha'),
    };
  },
};

export const LINES_PROGRAMS: EffectProgram[] = [
  moire,
  bands,
  topo,
  lookProgram(TERRAIN, terrainSrc),
  lookProgram(MOIRE_ENGRAVED, moireEngravedSrc),
  lookProgram(TOPO_ENGRAVING, topoEngravingSrc),
];
