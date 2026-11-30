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

/** Coerce one value to the param's kind, or undefined if it cannot be used. Numbers are clamped to [min, max]. */
export function validateValue(param: Param, value: unknown): ParamValue | undefined {
  switch (param.kind) {
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
      return Math.min(param.max, Math.max(param.min, value));
    }
    case 'color':
      return isHex(value) ? value.toLowerCase() : undefined;
    case 'select':
      return typeof value === 'string' && param.options.some((o) => o.value === value) ? value : undefined;
    case 'boolean':
      return typeof value === 'boolean' ? value : undefined;
  }
}

/** Keep only known params with usable values (unknown keys dropped, numbers clamped). */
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

/** Is a param used under the current params? (`when`: another param has one of the listed values.) */
export function isActive(param: Param, params: Params): boolean {
  if (!param.when) return true;
  return param.when.in.includes(String(params[param.when.param]));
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
