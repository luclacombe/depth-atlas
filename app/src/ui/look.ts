// The "look" (effect + params + preset) as pure functions: presets, Custom, Shuffle, control grouping and number
// formatting (docs/spec/ui.md §2). Everything here works from EffectInfo data; MAIN_PARAMS and UNITS are the only
// per-effect knowledge in the UI.
import type { EffectInfo, Param } from '@/core/effects';
import { isActive, resolveParams, validateValue } from '@/core/params';
import type { EffectId, Params } from '@/core/renderer';

export const CUSTOM = 'custom';

/**
 * The 3-4 most important params per effect (style, main colours, wavelength / count), shown first; every other
 * visible param goes under "Advanced". Ids hidden by `when` are skipped and the first four visible ones are used,
 * so a list may name more than four (topo: two-tone vs ramp inks; moiré: depth cycles fills in when the inks are
 * hidden). An effect missing here shows its first four params.
 */
export const MAIN_PARAMS: Partial<Record<EffectId, string[]>> = {
  depth: ['style', 'palette', 'invert'],
  moire: ['style', 'lambda', 'ink0', 'ink1', 'Ks'],
  bands: ['n', 'k', 'c1', 'c2'],
  topo: ['inkMode', 'n', 'majorInk', 'minorInk', 'ink0', 'ink1'],
};

/** At most this many params come first; the rest of a MAIN_PARAMS list fills in when some are hidden. */
const MAIN_MAX = 4;

/** Units for slider readouts and aria-valuetext (M2: a candidate for a `unit` field on Param). */
const UNITS: Partial<Record<EffectId, Record<string, { short: string; long: string }>>> = {
  moire: {
    lambda: { short: ' px', long: ' pixels' },
    angle: { short: '°', long: ' degrees' },
  },
};

/** Visible params split into the main group and "Advanced", each in display order. */
export function groupParams(info: EffectInfo, params: Params): { main: Param[]; advanced: Param[] } {
  const visible = info.params.filter((p) => isActive(p, params));
  const ids = MAIN_PARAMS[info.id] ?? info.params.slice(0, 4).map((p) => p.id);
  const main = ids
    .map((id) => visible.find((p) => p.id === id))
    .filter((p): p is Param => !!p)
    .slice(0, MAIN_MAX);
  return { main, advanced: visible.filter((p) => !main.includes(p)) };
}

/** Number of decimals a step implies (0.01 -> 2, 0.5 -> 1, 1 -> 0). */
export function decimals(step: number): number {
  const s = String(step);
  const exp = s.match(/e-(\d+)$/);
  if (exp) return Number(exp[1]);
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

type NumberParam = Extract<Param, { kind: 'number' }>;

export function formatNumber(p: NumberParam, v: number): string {
  return v.toFixed(decimals(p.step));
}

/** Slider readout with its unit, short ("5.0 px") or for screen readers ("5.0 pixels"). */
export function readout(effect: EffectId, p: NumberParam, v: number, long = false): string {
  const unit = UNITS[effect]?.[p.id];
  return formatNumber(p, v) + (unit ? (long ? unit.long : unit.short) : '');
}

/** Snap to the param's step grid and range. */
export function snap(p: NumberParam, v: number): number {
  const n = Math.round((v - p.min) / p.step);
  const s = Number((p.min + n * p.step).toFixed(decimals(p.step)));
  return Math.min(p.max, Math.max(p.min, s));
}

/** The full params of a preset (defaults <- preset). */
export const presetParams = (info: EffectInfo, presetId: string): Params => resolveParams(info, presetId);

/** The preset whose full params equal these, if any (a restored link shows its preset instead of "Custom"). */
export function matchPreset(info: EffectInfo, params: Params): string | undefined {
  return info.presets.find((pr) => {
    const full = resolveParams(info, pr.id);
    return info.params.every((p) => full[p.id] === params[p.id]);
  })?.id;
}

/** A param edit, validated like any other input; undefined if the value is not usable. */
export function withParam(info: EffectInfo, params: Params, id: string, value: unknown): Params | undefined {
  const p = info.params.find((q) => q.id === id);
  if (!p) return undefined;
  const v = validateValue(p, value);
  if (v === undefined) return undefined;
  return { ...params, [id]: v };
}

/**
 * Shuffle (ui.md §2): a random preset, then each number param moved to a random value within +-25% of its range
 * around the preset's value (clamped to the range, snapped to the step). Colours, selects and booleans keep the
 * preset's values.
 */
export function shuffle(
  info: EffectInfo,
  rng: () => number = Math.random,
): { presetId: string; params: Params } {
  const preset = info.presets[Math.min(info.presets.length - 1, Math.floor(rng() * info.presets.length))];
  const base = resolveParams(info, preset.id);
  const out: Params = { ...base };
  for (const p of info.params) {
    if (p.kind !== 'number') continue;
    const v = base[p.id] as number;
    const span = 0.25 * (p.max - p.min);
    const lo = Math.max(p.min, v - span);
    const hi = Math.min(p.max, v + span);
    out[p.id] = snap(p, lo + rng() * (hi - lo));
  }
  return { presetId: preset.id, params: out };
}

/** '#abc', 'abc', '#AABBCC' -> '#aabbcc'; undefined if it is not a colour. */
export function parseHex(input: string): string | undefined {
  let s = input.trim().toLowerCase();
  if (!s.startsWith('#')) s = '#' + s;
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + [...s.slice(1)].map((c) => c + c).join('');
  return /^#[0-9a-f]{6}$/.test(s) ? s : undefined;
}

/** Download name (ui.md §3): portrait-lab-<effect>-<preset>.png, "custom" once a param was edited. */
export const fileName = (effect: EffectId, presetId: string) => `portrait-lab-${effect}-${presetId}.png`;

/** "Sunset", or "Custom (from Sunset)" once edited. */
export function lookLabel(info: EffectInfo | undefined, presetId: string, basePreset: string): string {
  const name = (id: string) => info?.presets.find((p) => p.id === id)?.label ?? id;
  return presetId === CUSTOM ? `Custom (from ${name(basePreset)})` : name(presetId);
}
