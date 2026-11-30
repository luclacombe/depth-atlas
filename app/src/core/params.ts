// Params: defaults <- preset <- overrides, validation, and the URL hash encoding (docs/spec/foundation.md §4).
import { isHex } from './color';
import type { EffectInfo, Param, ParamValue } from './effects';
import type { EffectId, Params } from './renderer';

/** Every param at its default value (Param.default is the only source of defaults). */
export function defaultParams(info: EffectInfo): Params {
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
export function validateParams(info: EffectInfo, raw: unknown): Params {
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
  info: EffectInfo,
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

/** Does every condition of the param's `when` hold for these values? */
const conditionsHold = (param: Param, values: Params): boolean =>
  (param.when ?? []).every((c) => c.in.includes(String(values[c.param])));

/**
 * The params as they take effect (`when`, docs/spec/effects.md §4): a param whose conditions do not hold is at its
 * default, and missing params get their defaults. Conditions read the controlling param's *effective* value, so a
 * hidden select counts as its default (moiré woven reads the hidden `inkMode` as `ramp`, so `ink1` applies).
 * Controllers are declared before the params they control (effects/meta.test.ts), so one pass in declaration order
 * resolves every chain.
 */
export function effectiveParams(info: EffectInfo, params: Params): Params {
  const out: Params = {};
  for (const p of info.params) {
    const v = params[p.id] ?? p.default;
    out[p.id] = conditionsHold(p, out) ? v : p.default;
  }
  return out;
}

/** Is a param used under the current params? (Every condition of its `when` holds; see effectiveParams.) */
export function isActive(info: EffectInfo, param: Param, params: Params): boolean {
  return conditionsHold(param, effectiveParams(info, params));
}

// ---- URL hash: `e=<effect>&p=<base64url(JSON params)>` (no leading '#') ----

function toBase64Url(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): string {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

/** Hash fragment (without '#') that restores effect + params. Never contains the image. */
export function encodeParams(effect: EffectId, params: Params): string {
  return `e=${encodeURIComponent(effect)}&p=${toBase64Url(JSON.stringify(params))}`;
}

/**
 * Parse a hash made by encodeParams (a leading '#' is fine). Returns null if the effect is unknown or the hash is
 * not ours; otherwise full params resolved over the effect's defaults (bad values dropped, numbers clamped).
 */
export function decodeParams(
  hash: string,
  effects: EffectInfo[],
): { effect: EffectId; params: Params } | null {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const info = effects.find((e) => e.id === q.get('e'));
  if (!info) return null;
  let raw: unknown = {};
  const p = q.get('p');
  if (p) {
    try {
      raw = JSON.parse(fromBase64Url(p));
    } catch {
      raw = {};
    }
  }
  return { effect: info.id, params: { ...defaultParams(info), ...validateParams(info, raw) } };
}
