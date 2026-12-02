// The recipe codec (docs/spec/engine.md §6.5; ui.md 2.7, 3.4): everything needed to redraw an image on any photo,
// never the photo. One recipe, four forms:
//   json  canonical: { v: 1, subject, a: { look, preset?, params }, b?, mode?, where?, mix? }
//   hash  v0's e=<look>&p=<base64url JSON>&s=<mode>, plus pr (preset) and, for compose, e2 p2 pr2 mix mm mw
//   link  the app URL with that hash
//   code  the hash in base64url, for pasting
// The recipe panel, the URL hash and the CLI's --recipe (local.md §9) all go through here. Pure TypeScript, no DOM,
// so the CLI bundles it. It reads LOOKS itself (pure data, as the engine does).
import { LOOKS } from '@/effects/meta';
import type { LookId, LookInfo } from './effects';
import { SUBJECT_MODES, type SubjectMode } from './engine';
import { checkParams, resolveParams, validateParams } from './params';
import {
  BLEND_MODES,
  BLEND_WHERE,
  type Blend,
  type BlendMode,
  type BlendWhere,
  type Layer,
  type Params,
} from './renderer';

/** One look of a recipe. `params` holds only what differs from the preset; no `preset` means presets[0]. */
export interface RecipeLayer {
  look: LookId;
  preset?: string;
  params: Params;
}

export interface Recipe {
  v: 1;
  subject: SubjectMode;
  a: RecipeLayer;
  b?: RecipeLayer;
  mode?: BlendMode; // default chroma
  where?: BlendWhere; // default subject
  mix?: number; // α, 0..1; required with b
}

/**
 * A recipe that cannot be used as given: `problems` names every bad value (with the nearest valid one for numbers).
 * `repaired` is the recipe with each bad value dropped, snapped or set to its default, as v0 decoded its links, so a
 * link from an older version still opens; undefined when not even look A could be read.
 */
export class RecipeInvalid extends Error {
  override name = 'RecipeInvalid';
  constructor(
    readonly problems: string[],
    readonly repaired?: Recipe,
  ) {
    super(`invalid recipe:\n${problems.map((p) => `- ${p}`).join('\n')}`);
  }
}

const DEFAULT_MODE: BlendMode = 'chroma';
const DEFAULT_WHERE: BlendWhere = 'subject';
const JSON_KEYS = ['v', 'subject', 'a', 'b', 'mode', 'where', 'mix'];
const LAYER_KEYS = ['look', 'preset', 'params'];
const HASH_KEYS = ['e', 'p', 's', 'pr', 'e2', 'p2', 'pr2', 'mix', 'mm', 'mw'];

// base64url as in core/params.ts (v0's `p`), which keeps its helpers private
function toBase64Url(s: string): string {
  let bin = '';
  for (const b of new TextEncoder().encode(s)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): string {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const show = (v: unknown) => (typeof v === 'number' ? String(v) : (JSON.stringify(v) ?? String(v)));
const lookInfo = (id: unknown): LookInfo | undefined => LOOKS.find((l) => l.id === id);

/**
 * The canonical layer for a look drawn with `params` (any subset, full ones included) on top of `preset`: params
 * that equal the preset's value are left out, and presets[0] is not named. The UI builds its recipe with this.
 */
export function recipeLayer(look: LookId, params: Params, preset?: string): RecipeLayer {
  const info = lookInfo(look);
  if (!info) throw new RecipeInvalid([`unknown look ${show(look)}`]);
  const base = resolveParams(info, preset);
  const diff = Object.entries(validateParams(info, params)).filter(([k, v]) => base[k] !== v);
  const named =
    preset !== undefined && preset !== info.presets[0].id && info.presets.some((p) => p.id === preset);
  return { look, ...(named ? { preset } : {}), params: Object.fromEntries(diff) };
}

// ---- encoding ----

/** The hash fragment, without '#': e, p, s; pr; e2, p2, pr2, mix, mm, mw. Defaults are left out, so a one-look
 * recipe on presets[0] is exactly a v0 link (`e=…&p=…`, `&s=…` when not person). */
export function encodeHash(r: Recipe): string {
  const layer = (l: RecipeLayer, suffix: string) => {
    const q = [
      `e${suffix}=${encodeURIComponent(l.look)}`,
      `p${suffix}=${toBase64Url(JSON.stringify(l.params))}`,
    ];
    if (l.preset !== undefined && l.preset !== lookInfo(l.look)?.presets[0].id)
      q.push(`pr${suffix}=${encodeURIComponent(l.preset)}`);
    return q;
  };
  const [e, p, ...pr] = layer(r.a, '');
  const q = [e, p, ...(r.subject !== 'person' ? [`s=${r.subject}`] : []), ...pr];
  if (r.b) {
    q.push(...layer(r.b, '2'));
    if (r.mix !== undefined) q.push(`mix=${r.mix}`);
    if (r.mode !== undefined && r.mode !== DEFAULT_MODE) q.push(`mm=${r.mode}`);
    if (r.where !== undefined && r.where !== DEFAULT_WHERE) q.push(`mw=${r.where}`);
  }
  return q.join('&');
}

/** The code form: the hash in base64url. */
export function encodeCode(r: Recipe): string {
  return toBase64Url(encodeHash(r));
}

// ---- parsing ----

interface RawLayer {
  look: unknown;
  preset: unknown;
  params: unknown;
}
/** Where each value came from, for the messages: hash keys (e, pr, p) or JSON paths (a.look, a.preset, a.params). */
type Names = Record<keyof RawLayer, string>;

/** A layer from raw values: problems for what is wrong, and the layer with the bad parts dropped. */
function readLayer(raw: RawLayer, at: Names, problems: string[]): RecipeLayer | undefined {
  const info = lookInfo(raw.look);
  if (!info) {
    problems.push(`${at.look}: unknown look ${show(raw.look)}`);
    return undefined;
  }
  let preset: string | undefined;
  if (raw.preset !== undefined) {
    if (info.presets.some((p) => p.id === raw.preset)) preset = raw.preset as string;
    else {
      const known = info.presets.map((p) => p.id).join(', ');
      problems.push(`${at.preset}: ${show(raw.preset)} is not a preset of ${info.id} (known: ${known})`);
    }
  }
  let params: Record<string, unknown> = {};
  if (isRecord(raw.params)) {
    params = raw.params;
    for (const p of checkParams(info, params)) problems.push(`${at.params}.${p.message}`);
  } else if (raw.params !== undefined) problems.push(`${at.params}: expected an object of params`);
  return recipeLayer(info.id, validateParams(info, params), preset);
}

interface Parts {
  subject: unknown;
  a: RecipeLayer | undefined;
  hasB: boolean;
  b: RecipeLayer | undefined;
  mode: unknown;
  where: unknown;
  mix: unknown;
}

/** The recipe from checked layers and raw blend values; canonical: defaults left out. */
function assemble(
  parts: Parts,
  at: { subject: string; mode: string; where: string; mix: string; b: string },
  problems: string[],
): Recipe | undefined {
  let subject: SubjectMode = 'person';
  if (parts.subject !== undefined) {
    if (SUBJECT_MODES.includes(parts.subject as SubjectMode)) subject = parts.subject as SubjectMode;
    else
      problems.push(`${at.subject}: expected one of ${SUBJECT_MODES.join(', ')}, got ${show(parts.subject)}`);
  }
  const blend = [
    [at.mode, parts.mode],
    [at.where, parts.where],
    [at.mix, parts.mix],
  ] as const;
  if (!parts.hasB) {
    for (const [name, v] of blend)
      if (v !== undefined) problems.push(`${name}: only with a second look (${at.b})`);
    return parts.a && { v: 1, subject, a: parts.a };
  }
  // every blend value is checked, whatever else is wrong, so RecipeInvalid lists all problems at once
  let mixOk = false;
  if (parts.mix === undefined)
    problems.push(`${at.mix}: required with a second look (${at.b}), a number in 0..1`);
  else if (typeof parts.mix === 'number' && parts.mix >= 0 && parts.mix <= 1) mixOk = true;
  else problems.push(`${at.mix}: expected a number in 0..1, got ${show(parts.mix)}`);
  const pick = <T extends string>(name: string, v: unknown, ok: readonly T[], dflt: T): T | undefined => {
    if (v === undefined || v === dflt) return undefined;
    if (ok.includes(v as T)) return v as T;
    problems.push(`${name}: expected one of ${ok.join(', ')}, got ${show(v)}`);
    return undefined;
  };
  const mode = pick(at.mode, parts.mode, BLEND_MODES, DEFAULT_MODE);
  const where = pick(at.where, parts.where, BLEND_WHERE, DEFAULT_WHERE);
  if (!parts.a) return undefined;
  const r: Recipe = { v: 1, subject, a: parts.a };
  // repaired: without B or a usable mix, B has no defined weight, so only A is kept
  if (!parts.b || !mixOk) return r;
  r.b = parts.b;
  r.mix = parts.mix as number;
  if (mode) r.mode = mode;
  if (where) r.where = where;
  return r;
}

function fromJson(text: string, problems: string[]): Recipe | undefined {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    problems.push('not valid JSON');
    return undefined;
  }
  if (!isRecord(o)) {
    problems.push('expected a JSON object');
    return undefined;
  }
  const unknownKeys = (rec: Record<string, unknown>, known: string[], at: string) => {
    for (const k of Object.keys(rec))
      if (!known.includes(k)) problems.push(`${at}${k}: unknown key (known: ${known.join(', ')})`);
  };
  unknownKeys(o, JSON_KEYS, '');
  if (o.v !== 1) problems.push(`v: expected 1, got ${show(o.v)}`);
  const layer = (name: 'a' | 'b') => {
    const l = o[name];
    if (!isRecord(l)) {
      problems.push(`${name}: expected { look, preset?, params }, got ${show(l)}`);
      return undefined;
    }
    unknownKeys(l, LAYER_KEYS, `${name}.`);
    const at = { look: `${name}.look`, preset: `${name}.preset`, params: `${name}.params` };
    return readLayer({ look: l.look, preset: l.preset, params: l.params }, at, problems);
  };
  const hasB = o.b !== undefined;
  return assemble(
    {
      subject: o.subject,
      a: layer('a'),
      hasB,
      b: hasB ? layer('b') : undefined,
      mode: o.mode,
      where: o.where,
      mix: o.mix,
    },
    { subject: 'subject', mode: 'mode', where: 'where', mix: 'mix', b: 'b' },
    problems,
  );
}

function fromHash(hash: string, problems: string[]): Recipe | undefined {
  const q = new URLSearchParams(hash);
  for (const k of new Set(q.keys()))
    if (!HASH_KEYS.includes(k)) problems.push(`${k}: unknown key (known: ${HASH_KEYS.join(', ')})`);
  const params = (key: string): unknown => {
    const p = q.get(key);
    if (!p) return undefined; // absent or empty: no params, as v0 read it
    try {
      return JSON.parse(fromBase64Url(p));
    } catch {
      problems.push(`${key}: not base64url JSON`);
      return undefined;
    }
  };
  const get = (key: string) => q.get(key) ?? undefined;
  const layer = (suffix: string) =>
    readLayer(
      { look: get(`e${suffix}`), preset: get(`pr${suffix}`), params: params(`p${suffix}`) },
      { look: `e${suffix}`, preset: `pr${suffix}`, params: `p${suffix}` },
      problems,
    );
  const hasB = q.has('e2');
  if (!hasB) for (const k of ['p2', 'pr2']) if (q.has(k)) problems.push(`${k}: only with a second look (e2)`);
  const mix = get('mix');
  return assemble(
    {
      subject: get('s'),
      a: layer(''),
      hasB,
      b: hasB ? layer('2') : undefined,
      mode: get('mm'),
      where: get('mw'),
      // a number when it reads as one, so the message shows the text otherwise
      mix: mix === undefined || mix.trim() === '' || !Number.isFinite(Number(mix)) ? mix : Number(mix),
    },
    { subject: 's', mode: 'mm', where: 'mw', mix: 'mix', b: 'e2' },
    problems,
  );
}

/**
 * A recipe from any of its four forms: JSON, a link, a hash (with or without '#') or a code. Throws RecipeInvalid
 * listing every problem (unknown keys, looks or presets, params as checkParams reports them, blend values).
 * The result is canonical: params only where they differ from the preset, defaults left out.
 * Strict on purpose (the CLI exits 2 naming each problem); a page opening its own URL hash falls back to the
 * error's `repaired` recipe, as v0 silently dropped or snapped bad values.
 */
export function parseRecipe(text: string): Recipe {
  const t = text.trim();
  const problems: string[] = [];
  let r: Recipe | undefined;
  if (t.startsWith('{')) r = fromJson(t, problems);
  else if (t.includes('#')) r = fromHash(t.slice(t.indexOf('#') + 1), problems);
  else if (/^[A-Za-z0-9_-]+$/.test(t)) {
    let hash: string | undefined;
    try {
      hash = fromBase64Url(t);
    } catch {
      problems.push('not a recipe code (base64url of a link hash)');
    }
    if (hash !== undefined) r = fromHash(hash, problems);
  } else if (t) r = fromHash(t, problems);
  else problems.push('empty recipe');
  if (problems.length || !r) throw new RecipeInvalid(problems, r);
  return r;
}

/** What the engine draws: each layer's full params (defaults <- preset <- params), and the blend with its defaults. */
export function resolveRecipe(r: Recipe): { a: Layer; b?: Layer; blend?: Blend; subject: SubjectMode } {
  const layer = (l: RecipeLayer): Layer => {
    const info = lookInfo(l.look);
    if (!info) throw new RecipeInvalid([`unknown look ${show(l.look)}`]);
    return { look: l.look, params: resolveParams(info, l.preset, l.params) };
  };
  if (!r.b) return { a: layer(r.a), subject: r.subject };
  if (r.mix === undefined) throw new RecipeInvalid(['mix: required with a second look']);
  return {
    a: layer(r.a),
    b: layer(r.b),
    blend: { mode: r.mode ?? DEFAULT_MODE, where: r.where ?? DEFAULT_WHERE, mix: r.mix },
    subject: r.subject,
  };
}
