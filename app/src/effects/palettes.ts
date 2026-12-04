// Colour ramps shared by looks (docs/spec/looks.md §2.3). Pure data, DOM-free: the UI draws swatches from it and
// effects/program-kit.ts turns a palette into the shader's `uRamp` / `uRampN`. The Python twin keeps the same table
// in explore/appref/looks_common.py (palettes.test.ts checks they match).

/** At most 8 stops, positions increasing from 0 to 1; linear interpolation in sRGB values (np.interp). */
export interface Palette {
  label: string;
  stops: [pos: number, hex: string][];
}

export const PALETTES: Record<string, Palette> = {
  grey: {
    label: 'Grey',
    stops: [
      [0, '#000000'],
      [1, '#ffffff'],
    ],
  },
  sunset: {
    label: 'Sunset',
    stops: [
      [0, '#140c28'],
      [0.35, '#6e1e5a'],
      [0.6, '#e65a3c'],
      [0.85, '#fab45a'],
      [1, '#fff0d2'],
    ],
  },
  accent: {
    label: 'Accent',
    stops: [
      [0, '#58a6ff'],
      [0.55, '#bc8cff'],
      [1, '#f778ba'],
    ],
  },
  terrain: {
    label: 'Terrain',
    stops: [
      [0, '#28463c'],
      [0.3, '#78965a'],
      [0.55, '#dcc88c'],
      [0.8, '#be7850'],
      [1, '#faf5f0'],
    ],
  },
  bayer: {
    label: 'Bayer',
    stops: [
      [0, '#0e0c22'],
      [0.5, '#eb5f3c'],
      [1, '#f8ecd6'],
    ],
  },
  ember: {
    label: 'Ember',
    stops: [
      [0, '#0e0c22'],
      [1, '#ff965a'],
    ],
  },
  gameboy: {
    label: 'Game Boy',
    stops: [
      [0, '#0f380f'],
      [0.33, '#306230'],
      [0.67, '#8bac0f'],
      [1, '#9bbc0f'],
    ],
  },
  'ink-topo': {
    label: 'Ink',
    stops: [
      [0, '#0d1117'],
      [0.6, '#e65a3c'],
      [1, '#ffecc8'],
    ],
  },
  mono: {
    label: 'Mono',
    stops: [
      [0, '#0d1117'],
      [1, '#e6edf3'],
    ],
  },
};

/** The shader's ramp holds at most this many stops (`uniform vec4 uRamp[8]`). */
export const MAX_STOPS = 8;

/** A palette's colour at t (0..1), as the shader's `ramp` reads it; '#rrggbb'. */
export function sampleStops(stops: Palette['stops'], t: number): string {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  let k = stops.findIndex(([pos]) => t < pos);
  if (k <= 0) k = t <= stops[0][0] ? 0 : stops.length - 1;
  else {
    const [p0, h0] = stops[k - 1];
    const [p1, h1] = stops[k];
    const f = (t - p0) / (p1 - p0);
    const a = rgb(h0);
    const b = rgb(h1);
    return `#${a
      .map((v, i) =>
        Math.round(v + (b[i] - v) * f)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
  }
  return stops[k][1];
}
