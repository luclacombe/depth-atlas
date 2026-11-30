// The parity goldens (fixtures/<name>/golden/index.json, docs/spec/effects.md §5) against the shader programs:
// every program variant and every select / boolean value the shader sees is covered by a golden on fixture a,
// so a new style or option cannot ship without one.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EffectInfo } from '@/core/effects';
import { isActive, resolveParams } from '@/core/params';
import type { EffectId, Params } from '@/core/renderer';
import { EFFECTS } from './meta';
import { shaderInputs, shaderParams } from './programs';

interface Golden {
  file: string;
  effect: EffectId;
  preset: string;
  overrides: Params;
}

/** Same code path as a covered value, so no golden of its own. */
const NO_GOLDEN: Record<string, string> = {
  'bands.k=2': 'bands k3 and k4 run the same shader; k only sets the int modulo uK',
};

const goldens = (name: string): Golden[] =>
  JSON.parse(
    readFileSync(new URL(`../../fixtures/${name}/golden/index.json`, import.meta.url), 'utf8'),
  ) as Golden[];

const info = (id: string): EffectInfo => {
  const e = EFFECTS.find((x) => x.id === id);
  if (!e) throw new Error(`unknown effect ${id}`);
  return e;
};

const goldenParams = (g: Golden) =>
  shaderParams(info(g.effect), resolveParams(info(g.effect), g.preset, g.overrides));

describe('parity goldens', () => {
  for (const name of ['a', 'b'])
    it(`${name}: every golden names a real preset and only overrides params that apply`, () => {
      for (const g of goldens(name)) {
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
          expect(isActive(e, p!, params), `${g.file}: ${id} does not apply`).toBe(true);
        }
      }
    });

  it('a: one golden per program variant (effect + style)', () => {
    const covered = new Set(goldens('a').map((g) => shaderInputs(g.effect, goldenParams(g)).variant.key));
    const reachable = new Set<string>();
    for (const e of EFFECTS)
      for (const preset of e.presets)
        for (const p of e.params) {
          if (p.kind !== 'select') continue;
          for (const o of p.options) {
            const params = resolveParams(e, preset.id, { [p.id]: o.value });
            reachable.add(shaderInputs(e.id, params).variant.key);
          }
        }
    expect([...reachable].filter((k) => !covered.has(k))).toEqual([]);
  });

  it('a: every select option and boolean value reaches the shader in some golden', () => {
    const seen = goldens('a').map((g) => ({ effect: g.effect, params: goldenParams(g) }));
    const missing: string[] = [];
    for (const e of EFFECTS)
      for (const p of e.params) {
        const values =
          p.kind === 'select' ? p.options.map((o) => o.value) : p.kind === 'boolean' ? [false, true] : [];
        for (const v of values) {
          const key = `${e.id}.${p.id}=${String(v)}`;
          if (key in NO_GOLDEN) continue;
          if (!seen.some((s) => s.effect === e.id && s.params[p.id] === v)) missing.push(key);
        }
      }
    expect(missing).toEqual([]);
  });

  it('b: the three main paths', () => {
    expect(goldens('b').map((g) => g.file)).toEqual([
      'moire__classic.png',
      'bands__k3.png',
      'topo__two-tone.png',
    ]);
  });
});
