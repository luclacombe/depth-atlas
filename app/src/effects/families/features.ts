// Features family (docs/spec/looks.md §3.5): colours from what DINOv2 sees (field group `dino`). Every look applies
// recolour(·, hue, saturation) to the feature colour, which the photo fixes, so the presets change the treatment, not
// fixed colours. Pure data, DOM-free. Shaders in shaders/dino-*.frag.glsl, programs in features.gl.ts, twin in
// explore/appref/looks_features.py.
import type { LookInfo } from '@/core/effects';
import { azParam, bgParam, bumpParam, elParam, hueParam, numParam, PX, satParam } from '../params-kit';

// A fresh pair per look: params are plain objects and looks should not share them
const colour = () => [hueParam(), satParam()];

export const DINO: LookInfo = {
  id: 'dino',
  label: 'DINO',
  family: 'features',
  fields: ['dino'],
  main: ['hue', 'saturation', 'bg'],
  formula: ['g = guided PCA of the DINOv2 patch features, each 0..1', 'colour = recolour(g) on the subject'],
  params: [...colour(), bgParam('#000000')],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'shifted', label: 'Shifted', params: { hue: 120 } },
  ],
};

export const DINO_TEXTURE: LookInfo = {
  id: 'dino-texture',
  label: 'DINO texture',
  family: 'features',
  fields: ['dino'],
  main: ['hue', 'saturation', 'bg'],
  formula: ['r = the same components, unguided (blockier)', 'colour = recolour(r) on the subject'],
  params: [...colour(), bgParam('#000000')],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'muted', label: 'Muted', params: { saturation: 0.5, bg: '#0d1117' } },
  ],
};

export const DINO_BLOCKS: LookInfo = {
  id: 'dino-blocks',
  label: 'DINO blocks',
  family: 'features',
  fields: ['dino'],
  main: ['hue', 'saturation', 'bg'],
  formula: [
    'b = components 4 to 6 on a 48 × 48 grid',
    'colour = recolour(b) in blocks that hold the subject',
  ],
  params: [...colour(), bgParam('#000000')],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'shifted', label: 'Shifted', params: { hue: 200 } },
  ],
};

export const DINO_CLAY: LookInfo = {
  id: 'dino-clay',
  label: 'DINO clay',
  family: 'features',
  fields: ['dino'],
  main: ['az', 'el', 'hue'],
  formula: [
    'n′ = normalize(b · n_x, b · n_y, n_z)',
    'colour = recolour(g) · (0.2 + 0.95 · clamp(n′ · L, 0, 1))',
  ],
  params: [azParam(-144), elParam(33), ...colour(), bumpParam(), bgParam('#08080c')],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    // looks.md says az 180; 179 is the same light to the eye, and programs.test.ts swaps az for its other end (-180)
    // to prove it is wired, which at 180 is the same light and would read as "az changes nothing"
    { id: 'side', label: 'Side', params: { az: 179, el: 20 } },
  ],
};

export const DINO_MOIRE: LookInfo = {
  id: 'dino-moire',
  label: 'DINO moiré',
  family: 'features',
  fields: ['dino'],
  main: ['lambda', 'K', 'hue'],
  formula: [
    's = ½ + ½ sin(2π (Y / λ + d · K))',
    'colour = recolour(g) · (0.25 + 0.85 · s), d = depth blurred',
  ],
  params: [
    numParam('lambda', 'Period', [3, 10, 0.01], 5, {
      unit: PX,
      symbol: 'λ',
      hint: 'Distance between stripes at the start, before depth bends them.',
    }),
    numParam('K', 'Bend', [4, 20, 0.01], 10, {
      symbol: 'K',
      hint: 'How strongly depth shifts the stripes: more stripes cross each depth step.',
    }),
    ...colour(),
    bgParam('#000000'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'fine', label: 'Fine', params: { lambda: 3.5, K: 14 } },
  ],
};

export const DINO_TOPO: LookInfo = {
  id: 'dino-topo',
  label: 'DINO topo',
  family: 'features',
  fields: ['dino'],
  main: ['n', 'hue', 'saturation'],
  formula: ['l = contour(g_0 · n, width), g_0 blurred', 'colour = recolour(g) · (base + l)'],
  params: [
    numParam('n', 'Levels', [10, 60, 1], 28, {
      symbol: 'n',
      hint: 'Number of contour lines across the first feature component.',
    }),
    ...colour(),
    numParam('width', 'Line width', [0.5, 2, 0.01], 1.2, {
      symbol: 'w',
      hint: 'Thickness of the contour lines.',
    }),
    numParam('base', 'Base light', [0, 0.5, 0.01], 0.15, {
      hint: 'Brightness between the lines; the lines add to it.',
    }),
    bgParam('#06060a'),
  ],
  presets: [
    { id: 'default', label: 'Default', params: {} },
    { id: 'dense', label: 'Dense', params: { n: 48 } },
  ],
};

export const FEATURES_LOOKS: LookInfo[] = [DINO, DINO_TEXTURE, DINO_BLOCKS, DINO_CLAY, DINO_MOIRE, DINO_TOPO];
