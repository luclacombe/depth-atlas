// Params: defaults <- preset <- overrides, validation, and the URL hash encoding (docs/spec/foundation.md §4).
// DOM-free: the CLI imports it in Node (docs/spec/local.md §9).
import { isHex } from './color';
import type { Condition, LookId, LookInfo, Param, ParamValue } from './effects';
import { SUBJECT_MODES, type SubjectMode } from './engine';
import type { Params } from './renderer';

/** Every param at its default value (Param.default is the only source of defaults). */
export function defaultParams(info: LookInfo): Params {
  const out: Params = {};
  for (const p of info.params) out[p.id] = p.default;
  return out;
}

/** Number of decimals a step implies (0.01 -> 2, 0.5 -> 1, 1 -> 0, 1e-7 -> 7). */
export function decimals(step: number): number {
  const s = String(step);
  const exp = s.match(/e-(\d+)$/);
  if (exp) return Number(exp[1]);
  const dot = s.indexOf('.');
  return dot < 0 ? 0 : s.length - dot - 1;
}

type NumberParam = Extract<Param, { kind: 'number' }>;

/** Snap to the param's step grid (counted from min, rounded to the step's decimals) and clamp to [min, max]. */
export function snapToStep(p: NumberParam, v: number): number {
  const n = Math.round((v - p.min) / p.step);
  const s = Number((p.min + n * p.step).toFixed(Math.max(decimals(p.step), decimals(p.min))));
  return Math.min(p.max, Math.max(p.min, s));
}

/**
 * Coerce one value to the param's kind, or undefined if it cannot be used. Numbers are snapped to the step grid
 * and clamped to [min, max] (M3: so a hand-edited URL cannot give topo a fractional `majorEvery`).
 */
export function validateValue(param: Param, value: unknown): ParamValue | undefined {
  switch (param.kind) {
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
      return snapToStep(param, value);
    }
    case 'color':
      return isHex(value) ? value.toLowerCase() : undefined;
    case 'select':
      return typeof value === 'string' && param.options.some((o) => o.value === value) ? value : undefined;
    case 'boolean':
      return typeof value === 'boolean' ? value : undefined;
  }
}

/** Keep only known params with usable values (unknown keys dropped, numbers snapped and clamped). */
export function validateParams(info: LookInfo, raw: unknown): Params {
  const out: Params = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const rec = raw as Record<string, unknown>;
  for (const p of info.params) {
    if (!Object.prototype.hasOwnProperty.call(rec, p.id)) continue;
    const v = validateValue(p, rec[p.id]);
    if (v !== undefined) out[p.id] = v;
  }
  return out;
}

/**
 * Full params for an effect: defaults <- preset <- overrides. Preset values and overrides are validated like any
 * other input. An unknown presetId falls back to presets[0] (the default look).
 */
export function resolveParams(
  info: LookInfo,
  presetId?: string,
  overrides?: Record<string, unknown>,
): Params {
  const preset = info.presets.find((p) => p.id === presetId) ?? info.presets[0];
  return {
    ...defaultParams(info),
    ...validateParams(info, preset?.params ?? {}),
    ...validateParams(info, overrides ?? {}),
  };
}

const holds = (c: Condition, values: Params, subject: SubjectMode): boolean =>
  'subject' in c ? c.subject.includes(subject) : c.in.includes(String(values[c.param]));

/** Does every condition of the param's `when` hold for these values and this subject mode? */
const conditionsHold = (param: Param, values: Params, subject: SubjectMode): boolean =>
  (param.when ?? []).every((c) => holds(c, values, subject));

/**
 * The params as they take effect (`when`, docs/spec/effects.md §4): a param whose conditions do not hold is at its
 * default, and missing params get their defaults. Conditions read the controlling param's *effective* value, so a
 * hidden select counts as its default (moiré woven reads the hidden `inkMode` as `ramp`, so `ink1` applies).
 * Controllers are declared before the params they control (effects/meta.test.ts), so one pass in declaration order
 * resolves every chain. A `subject` condition hides only params the shader ignores in that mode, so a caller that
 * does not know the mode (the renderer) can use the default and draw the same picture.
 */
export function effectiveParams(info: LookInfo, params: Params, subject: SubjectMode = 'person'): Params {
  const out: Params = {};
  for (const p of info.params) {
    const v = params[p.id] ?? p.default;
    out[p.id] = conditionsHold(p, out, subject) ? v : p.default;
  }
  return out;
}

/** Is a param used under the current params and mode? (Every condition of its `when` holds; see effectiveParams.) */
export function isActive(
  info: LookInfo,
  param: Param,
  params: Params,
  subject: SubjectMode = 'person',
): boolean {
  return conditionsHold(param, effectiveParams(info, params, subject), subject);
}

// ---- Strict checking for the CLI: report, never drop or snap (an agent learns the real bounds) ----

export interface ParamProblem {
  param: string;
  /** One line naming the param, what is wrong and what is allowed. */
  message: string;
  /** The closest valid value, for a number out of range or off its step grid. */
  nearest?: number;
}

/**
 * Every problem with user-given params, under the rules validateParams applies silently: unknown ids, wrong kinds,
 * numbers out of range or off the step grid (with the nearest valid value), unknown options, malformed colours.
 */
export function checkParams(info: LookInfo, raw: Record<string, unknown>): ParamProblem[] {
  const problems: ParamProblem[] = [];
  for (const [id, value] of Object.entries(raw)) {
    const p = info.params.find((q) => q.id === id);
    if (!p) {
      const known = info.params.map((q) => q.id).join(', ');
      problems.push({ param: id, message: `${id}: unknown param of ${info.id} (known: ${known})` });
      continue;
    }
    const problem = checkValue(p, value);
    if (problem) problems.push({ param: id, ...problem, message: `${id}: ${problem.message}` });
  }
  return problems;
}

function checkValue(p: Param, v: unknown): Omit<ParamProblem, 'param'> | undefined {
  // String() for numbers: JSON would print NaN and Infinity as null
  const got = typeof v === 'number' ? String(v) : (JSON.stringify(v) ?? String(v));
  switch (p.kind) {
    case 'number': {
      const grid = `${p.min}..${p.max} step ${p.step}`;
      if (typeof v !== 'number' || !Number.isFinite(v))
        return { message: `expected a number in ${grid}, got ${got}` };
      const nearest = snapToStep(p, v);
      if (nearest === v) return undefined;
      const what = v < p.min || v > p.max ? 'out of range' : 'off the step grid';
      return { message: `${v} is ${what} ${grid}; nearest valid value ${nearest}`, nearest };
    }
    case 'color':
      return isHex(v) ? undefined : { message: `expected a colour #rrggbb, got ${got}` };
    case 'select': {
      if (validateValue(p, v) !== undefined) return undefined;
      return { message: `expected one of ${p.options.map((o) => o.value).join(', ')}, got ${got}` };
    }
    case 'boolean':
      return typeof v === 'boolean' ? undefined : { message: `expected true or false, got ${got}` };
  }
}

// ---- URL hash: `e=<look>&p=<base64url(JSON params)>`, M5: `&s=scene|object` (no leading '#'; engine.md §6.4) ----

/** UTF-8 text as base64url without padding (v0's `p`; the recipe codec uses it too). */
export function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The inverse of toBase64Url. Throws on bad base64 or bad UTF-8 (callers treat both as an unreadable link). */
export function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Hash fragment (without '#') that restores look + params + subject mode. Never contains the image. */
export function encodeParams(look: LookId, params: Params, subject: SubjectMode = 'person'): string {
  const s = subject === 'person' ? '' : `&s=${subject}`; // person is the default, so v0 links stay valid
  return `e=${encodeURIComponent(look)}&p=${toBase64Url(JSON.stringify(params))}${s}`;
}

/**
 * Parse a hash made by encodeParams (a leading '#' is fine). Returns null if the look is unknown or the hash is
 * not ours; otherwise full params resolved over the look's defaults (bad values dropped, numbers clamped), and the
 * subject mode (person when absent or unknown). The look keeps its v0 key `effect`: no app code reads it any more, only core/recipe.test.ts, which
 * checks that every recipe still decodes as an old v0 link did. Renaming it would touch those tests for no gain.
 */
export function decodeParams(
  hash: string,
  looks: LookInfo[],
): { effect: LookId; params: Params; subject: SubjectMode } | null {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const info = looks.find((l) => l.id === q.get('e'));
  if (!info) return null;
  const subject = SUBJECT_MODES.find((m) => m === q.get('s')) ?? 'person';
  let raw: unknown = {};
  const p = q.get('p');
  if (p) {
    try {
      raw = JSON.parse(fromBase64Url(p));
    } catch {
      raw = {};
    }
  }
  return { effect: info.id, params: { ...defaultParams(info), ...validateParams(info, raw) }, subject };
}
