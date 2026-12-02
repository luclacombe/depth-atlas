// Depth family programs (docs/spec/looks.md §3.1). v0's depth keeps its hand-written uniforms and style defines;
// normals is a look after v0: lookProgram, uniforms by the rule (effects/program-kit.ts).
import depthSrc from '../shaders/depth.frag.glsl?raw';
import normalsSrc from '../shaders/normals.frag.glsl?raw';
import reliefSrc from '../shaders/relief.frag.glsl?raw';
import { EffectNotImplemented, lookProgram, oneHot, str, type EffectProgram } from '../program-kit';
import { DEPTH, NORMALS, RELIEF } from './depth';

const depth: EffectProgram = {
  info: DEPTH,
  variant(p) {
    const style = str(p, 'style');
    return {
      key: `depth:${style}`,
      fragment: depthSrc,
      defines: oneHot('STYLE', ['scene', 'subject'], style, 'depth style'),
    };
  },
  uniforms(p) {
    const palette = str(p, 'palette');
    if (palette !== 'grey' && palette !== 'sunset')
      throw new EffectNotImplemented(`depth palette "${palette}"`);
    return { uSunset: palette === 'sunset', uInvert: p.invert === true };
  },
};

export const DEPTH_PROGRAMS: EffectProgram[] = [
  depth,
  lookProgram(NORMALS, normalsSrc),
  lookProgram(RELIEF, reliefSrc),
];
