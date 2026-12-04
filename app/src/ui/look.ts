// A look's controls as pure functions of its LookInfo data (docs/spec/ui.md §2.4, §3.2): which params show first,
// presets and the "edited" mark, seeded randomise, number readouts, formula text. MAIN_MAX is the only number the
// UI knows about looks; everything else comes from the data (engine.md §6.2).
import type { LookInfo, Param } from '@/core/effects';
import type { SubjectMode } from '@/core/engine';
import { decimals, isActive, resolveParams, snapToStep, validateValue } from '@/core/params';
import type { Params } from '@/core/renderer';

/** How many of a look's `main` params show open (UX decision 2); the rest go under "All parameters". */
export const MAIN_MAX = 3;

/** A colour of the picture: a colour param, or a palette (with its custom colours, which are colour params). */
export const isColour = (p: Param) => p.kind === 'color' || (p.kind === 'select' && p.palette === true);

/**
 * Visible params (their `when` holds for these values and this mode) in three groups: `main`, the first MAIN_MAX
 * ids of the look's `main` that are not colours; `colours`, every colour of the picture (palette first, then in
 * `params` order: background, paper and inks are never folded away, owner 2026-12-04); `rest`, the others.
 * A look whose `main` is all colours (studio) shows its first other params instead.
 */
export function groupParams(
  info: LookInfo,
  params: Params,
  subject: SubjectMode,
): { main: Param[]; colours: Param[]; rest: Param[] } {
  const visible = info.params.filter((p) => isActive(info, p, params, subject));
  const colours = [
    ...visible.filter((p) => p.kind === 'select'),
    ...visible.filter((p) => p.kind !== 'select'),
  ].filter(isColour);
  const others = visible.filter((p) => !isColour(p));
  let main = info.main
    .map((id) => others.find((p) => p.id === id))
    .filter((p): p is Param => !!p)
    .slice(0, MAIN_MAX);
  if (!main.length) main = others.slice(0, MAIN_MAX);
  return { main, colours, rest: others.filter((p) => !main.includes(p)) };
}

/** The full params of a preset (defaults <- preset). */
export const presetParams = (info: LookInfo, presetId: string): Params => resolveParams(info, presetId);

/**
 * Do these params differ from the preset's (the inspector's "edited" mark, the file name's `custom`)? Params their
 * `when` hides do not count: the custom palette's colours, kept after going back to a named palette, draw nothing.
 */
export function isEdited(info: LookInfo, presetId: string, params: Params): boolean {
  const base = presetParams(info, presetId);
  return info.params.some((p) => base[p.id] !== params[p.id] && isActive(info, p, params));
}

/** The preset whose full params equal these, if any (a v0 link names no preset, but may be one exactly). */
export function matchPreset(info: LookInfo, params: Params): string | undefined {
  return info.presets.find((pr) => !isEdited(info, pr.id, params))?.id;
}

/** A param edit, validated like any other input (numbers snapped and clamped); undefined if unusable. */
export function withParam(info: LookInfo, params: Params, id: string, value: unknown): Params | undefined {
  const p = info.params.find((q) => q.id === id);
  if (!p) return undefined;
  const v = validateValue(p, value);
  return v === undefined ? undefined : { ...params, [id]: v };
}

/** mulberry32: a small seeded PRNG, so a seed repeats its draw exactly (ui.md §3.2). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A new seed: a 4-digit integer, short enough to read and type. */
export const newSeed = (rng: () => number = Math.random) => 1000 + Math.floor(rng() * 9000);

/**
 * Randomise (ui.md §3.2): each number param drawn within ±25% of its range around the preset's value (clamped,
 * snapped to its step), in `params` order, so a seed repeats; colours, selects and booleans keep `current` (the
 * palette and colours the user chose), else the preset's values.
 */
export function randomise(info: LookInfo, presetId: string, seed: number, current?: Params): Params {
  const rng = mulberry32(seed);
  const base = presetParams(info, presetId);
  const out: Params = { ...base };
  for (const p of info.params) {
    if (p.kind !== 'number') {
      if (current && p.id in current) out[p.id] = current[p.id];
      continue;
    }
    const v = base[p.id] as number;
    const span = 0.25 * (p.max - p.min);
    const lo = Math.max(p.min, v - span);
    const hi = Math.min(p.max, v + span);
    out[p.id] = snapToStep(p, lo + rng() * (hi - lo));
  }
  return out;
}

type NumberParam = Extract<Param, { kind: 'number' }>;

export const formatNumber = (p: NumberParam, v: number) => v.toFixed(decimals(p.step));

/** Readout with the unit: short for the eye ("5.0 px"), long for screen readers ("5.0 pixels"). */
export function readout(p: NumberParam, v: number, long = false): string {
  return formatNumber(p, v) + (p.unit ? (long ? p.unit.long : p.unit.short) : '');
}

/** '#abc', 'abc', '#AABBCC' -> '#aabbcc'; undefined if it is not a colour. */
export function parseHex(input: string): string | undefined {
  let s = input.trim().toLowerCase();
  if (!s.startsWith('#')) s = '#' + s;
  if (/^#[0-9a-f]{3}$/.test(s)) s = '#' + [...s.slice(1)].map((c) => c + c).join('');
  return /^#[0-9a-f]{6}$/.test(s) ? s : undefined;
}

/** Export name (ui.md §2.9): depth-atlas-<look>-<preset>.png, `custom` once a param differs from the preset. */
export const fileName = (look: string, preset: string, edited: boolean) =>
  `depth-atlas-${look}-${edited ? 'custom' : preset}.png`;

/** One run of formula text: plain, a subscript (`_x`) or a superscript (`^x`). */
export interface Run {
  text: string;
  kind?: 'sub' | 'sup';
}

/**
 * Display text of a formula line or symbol as runs: `K_s` -> K, sub s; `n_z)^2.5` -> n, sub z, ), sup 2.5.
 * A script is the word right after the mark (letters, digits, dots; `^` also takes one other character, as in
 * `x^γ`). Formulas are display text (engine.md §6.2), so anything else stays as written.
 */
export function formulaRuns(text: string): Run[] {
  const runs: Run[] = [];
  const re = /([_^])([\p{L}\p{N}.]+|\S)/gu;
  let at = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > at) runs.push({ text: text.slice(at, m.index) });
    runs.push({ text: m[2], kind: m[1] === '_' ? 'sub' : 'sup' });
    at = m.index + m[0].length;
  }
  if (at < text.length) runs.push({ text: text.slice(at) });
  return runs;
}

const GREEK: Record<string, string> = {
  α: 'alpha',
  β: 'beta',
  γ: 'gamma',
  δ: 'delta',
  ε: 'epsilon',
  θ: 'theta',
  κ: 'kappa',
  λ: 'lambda',
  μ: 'mu',
  ρ: 'rho',
  σ: 'sigma',
  τ: 'tau',
  φ: 'phi',
  ω: 'omega',
};

/** A symbol as words for screen readers (ui.md §5): 'λ' -> 'lambda', 'K_s' -> 'K sub s'. */
export function spokenSymbol(symbol: string): string {
  return formulaRuns(symbol)
    .map((r) => {
      const words = [...r.text].map((c) => GREEK[c] ?? c).join(' ');
      return r.kind === 'sub' ? `sub ${words}` : r.kind === 'sup' ? `to the ${words}` : words;
    })
    .join(' ');
}
