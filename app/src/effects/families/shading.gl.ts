// Shading family programs (docs/spec/looks.md §3.3): lookProgram per look, uniforms by the rule
// (effects/program-kit.ts); chrome's sky ramps are its only extras.
import { hex } from '@/core/color';
import { MAX_STOPS } from '../palettes';
import { lookProgram, type EffectProgram } from '../program-kit';
import chromeSrc from '../shaders/chrome.frag.glsl?raw';
import claySrc from '../shaders/clay.frag.glsl?raw';
import engravedSrc from '../shaders/engraved.frag.glsl?raw';
import foilSrc from '../shaders/foil.frag.glsl?raw';
import glowSrc from '../shaders/glow.frag.glsl?raw';
import scanSrc from '../shaders/scan.frag.glsl?raw';
import studioSrc from '../shaders/studio.frag.glsl?raw';
import xraySrc from '../shaders/xray.frag.glsl?raw';
import { CHROME, CLAY, ENGRAVED, FOIL, GLOW, SCAN, STUDIO, XRAY } from './shading';

type Stops = [pos: number, hex: string][];

/**
 * Chrome's environments, in the order of its `sky` options: a sky (above the horizon, by height) and a ground
 * (below it, by depth below). Not PALETTES: nothing else uses them. The shader hard-codes the stop counts
 * (4 and 3), so every sky and ground here must have exactly that many.
 */
export const CHROME_SKIES: { sky: Stops; ground: Stops }[] = [
  {
    // sunset
    sky: [
      [0, '#ffaa5a'],
      [0.15, '#f55a46'],
      [0.45, '#781e64'],
      [1, '#140a32'],
    ],
    ground: [
      [0, '#965046'],
      [0.4, '#3c2332'],
      [1, '#19121e'],
    ],
  },
  {
    // ice
    sky: [
      [0, '#e6f4ff'],
      [0.2, '#7cc4ff'],
      [0.5, '#2a4a8c'],
      [1, '#0a1024'],
    ],
    ground: [
      [0, '#5a6470'],
      [0.4, '#1c222c'],
      [1, '#0a0c10'],
    ],
  },
];

/** All skies' stops as one `vec4[MAX_STOPS * skies]` (rgb, position), each sky padded to MAX_STOPS. */
function stopsUniform(of: 'sky' | 'ground', count: number) {
  const out: number[] = [];
  for (const entry of CHROME_SKIES) {
    const stops = entry[of];
    if (stops.length !== count)
      throw new Error(`chrome ${of}: ${stops.length} stops, the shader reads ${count}`);
    const flat = stops.flatMap(([pos, c]) => [...hex(c), pos]);
    out.push(...flat, ...Array<number>(4 * MAX_STOPS - flat.length).fill(0));
  }
  return { vec4: out };
}

const chromeUniforms = () => ({
  uSkyStops: stopsUniform('sky', 4),
  uGroundStops: stopsUniform('ground', 3),
});

export const SHADING_PROGRAMS: EffectProgram[] = [
  lookProgram(CLAY, claySrc),
  lookProgram(STUDIO, studioSrc),
  lookProgram(CHROME, chromeSrc, chromeUniforms),
  lookProgram(FOIL, foilSrc),
  lookProgram(SCAN, scanSrc),
  lookProgram(ENGRAVED, engravedSrc),
  lookProgram(XRAY, xraySrc),
  lookProgram(GLOW, glowSrc),
];
