/** GitHub dark palette (docs/spec/foundation.md §4), used across effects and UI. */
export const GH = {
  canvas: '#0d1117',
  subtle: '#161b22',
  border: '#30363d',
  fg: '#e6edf3',
  muted: '#7d8590',
  blue: '#58a6ff',
  purple: '#bc8cff',
  pink: '#f778ba',
  green: '#3fb950',
  orange: '#f0883e',
} as const;

const HEX = /^#[0-9a-fA-F]{6}$/;

export function isHex(s: unknown): s is string {
  return typeof s === 'string' && HEX.test(s);
}

/** '#rrggbb' -> [r, g, b] in 0..1 (plain sRGB numbers, no linearisation, like the lab). Throws on bad input. */
export function hex(s: string): [number, number, number] {
  if (!isHex(s)) throw new Error(`not a #rrggbb colour: ${JSON.stringify(s)}`);
  return [
    parseInt(s.slice(1, 3), 16) / 255,
    parseInt(s.slice(3, 5), 16) / 255,
    parseInt(s.slice(5, 7), 16) / 255,
  ];
}
