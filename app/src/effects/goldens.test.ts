// The parity goldens (fixtures/<name>/golden/index*.json; docs/spec/effects.md §5, looks.md §5) against the looks:
// every look has a golden at its default, every program variant and every select / boolean value that changes the
// program's code is covered on fixture a, and fixtures b and c carry the goldens looks.md §5 lists, so a new look,
// style or option cannot ship without one.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { LookInfo } from '@/core/effects';
import type { SubjectMode } from '@/core/engine';
import { isActive, resolveParams } from '@/core/params';
import type { Params } from '@/core/renderer';
import { BANDS, DEPTH, LOOKS, MOIRE, TOPO } from './meta';
import { shaderInputs, shaderParams } from './programs';

/** The four looks v0 shipped. */
const V0_LOOKS = [DEPTH, MOIRE, BANDS, TOPO];

interface Golden {
  file: string;
  effect: string;
  preset: string;
  overrides: Params;
  subject?: SubjectMode;
}

/**
 * Select or boolean values with no golden of their own: uniform-only choices that cannot break separately
 * (looks.md §5 point 4). A look after v0's `palette: true` selects are exempt too, without a line here (v0 depth's
 * palette switches a code path, so it keeps its goldens).
 */
const NO_GOLDEN: Record<string, string> = {
  'bands.k=2': 'bands k3 and k4 run the same shader; k only sets the int modulo uK',
  'depth.palette=custom':
    'three colour uniforms; tests/engine/looks.spec.ts draws it against the grey palette',
  'chrome.sky': 'two fixed ramp pairs passed as uniforms',
  'fourier-rgb.order': 'a channel permutation by an int uniform, one path for all orders',
  'fourier-band.band': 'picks one precomputed channel by an int uniform',
};

/** Fixture c's goldens in other subject modes (looks.md §5 point 3), required once the look exists. */
const FIXTURE_C: [look: string, subject: SubjectMode][] = [
  ['depth', 'object'],
  ['clay', 'object'],
  ['dino', 'object'],
  ['ink', 'object'],
  ['clay', 'scene'],
  ['bands', 'scene'],
];

const FIXTURES = new URL('../../fixtures/', import.meta.url);

/** Every golden of a fixture: index.json (v0) and index-<family>.json, as the parity test reads them. */
const goldens = (name: string): Golden[] =>
  readdirSync(new URL(`${name}/golden/`, FIXTURES))
    .filter((f) => /^index(-[\w-]+)?\.json$/.test(f))
    .sort()
    .flatMap((f) => JSON.parse(readFileSync(new URL(`${name}/golden/${f}`, FIXTURES), 'utf8')) as Golden[]);

const info = (id: string): LookInfo => {
  const e = LOOKS.find((x) => x.id === id);
  if (!e) throw new Error(`unknown look ${id}`);
  return e;
};

const goldenParams = (g: Golden) =>
  shaderParams(info(g.effect), resolveParams(info(g.effect), g.preset, g.overrides));

/** The values of a select or boolean param; [] for the others. */
const values = (p: LookInfo['params'][number]) =>
  p.kind === 'select' ? p.options.map((o) => o.value) : p.kind === 'boolean' ? [false, true] : [];

describe('parity goldens', () => {
  for (const name of ['a', 'b', 'c'])
    it(`${name}: every golden names a real look and preset and only overrides params that apply`, () => {
      for (const g of goldens(name)) {
        expect(existsSync(new URL(`${name}/golden/${g.file}`, FIXTURES)), g.file).toBe(true);
        const e = info(g.effect);
        expect(
          e.presets.map((p) => p.id),
          g.file,
        ).toContain(g.preset);
        const params = resolveParams(e, g.preset, g.overrides);
        for (const [id, v] of Object.entries(g.overrides)) {
          const p = e.params.find((q) => q.id === id);
          expect(p, `${g.file}: ${id}`).toBeDefined();
          expect(params[id], `${g.file}: ${id} must survive validation`).toEqual(v);
          expect(isActive(e, p!, params, g.subject), `${g.file}: ${id} does not apply`).toBe(true);
        }
      }
    });

  it('a: every look has a golden at its default (presets[0], no overrides, person mode)', () => {
    const defaults = goldens('a').filter(
      (g) => g.preset === info(g.effect).presets[0].id && Object.keys(g.overrides).length === 0 && !g.subject,
    );
    expect(LOOKS.map((l) => l.id).filter((id) => !defaults.some((g) => g.effect === id))).toEqual([]);
  });

  it('a: one golden per program variant (look + style)', () => {
    const covered = new Set(goldens('a').map((g) => shaderInputs(g.effect, goldenParams(g)).variant.key));
    const reachable = new Set<string>();
    for (const e of LOOKS)
      for (const preset of e.presets) {
        reachable.add(shaderInputs(e.id, resolveParams(e, preset.id)).variant.key);
        for (const p of e.params) {
          if (p.kind !== 'select') continue;
          for (const o of p.options) {
            const params = resolveParams(e, preset.id, { [p.id]: o.value });
            reachable.add(shaderInputs(e.id, params).variant.key);
          }
        }
      }
    expect([...reachable].filter((k) => !covered.has(k))).toEqual([]);
  });

  it('a: every select option and boolean value that changes the code reaches the shader in some golden', () => {
    const seen = goldens('a').map((g) => ({ effect: g.effect, params: goldenParams(g) }));
    const missing: string[] = [];
    for (const e of LOOKS)
      for (const p of e.params) {
        if (p.kind === 'select' && p.palette && !V0_LOOKS.includes(e)) continue;
        if (`${e.id}.${p.id}` in NO_GOLDEN) continue;
        for (const v of values(p)) {
          const key = `${e.id}.${p.id}=${String(v)}`;
          if (key in NO_GOLDEN) continue;
          if (!seen.some((s) => s.effect === e.id && s.params[p.id] === v)) missing.push(key);
        }
      }
    expect(missing).toEqual([]);
  });

  it('NO_GOLDEN names only real params and values (a stale exemption hides nothing)', () => {
    // An exemption for a look that is not built yet stays until its unit lands.
    for (const key of Object.keys(NO_GOLDEN)) {
      const [, look, param, value] = /^([\w-]+)\.(\w+)(?:=(.+))?$/.exec(key)!;
      const e = LOOKS.find((l) => l.id === look);
      if (!e) continue;
      const p = e.params.find((q) => q.id === param);
      expect(p, key).toBeDefined();
      if (value !== undefined) expect(values(p!).map(String), key).toContain(value);
    }
  });

  it('b: v0 keeps its three main paths, and every family with looks has a golden', () => {
    const b = goldens('b');
    expect(b.filter((g) => V0_LOOKS.some((e) => e.id === g.effect)).map((g) => g.file)).toEqual([
      'moire__classic.png',
      'bands__k3.png',
      'topo__two-tone.png',
    ]);
    const families = new Set(LOOKS.map((l) => l.family));
    expect([...families].filter((f) => !b.some((g) => info(g.effect).family === f))).toEqual([]);
  });

  it('c: the other-mode goldens of every look that exists', () => {
    const c = goldens('c');
    const missing = FIXTURE_C.filter(
      ([look, subject]) =>
        LOOKS.some((l) => l.id === look) && !c.some((g) => g.effect === look && g.subject === subject),
    );
    expect(missing).toEqual([]);
  });
});
