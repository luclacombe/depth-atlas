// The recipe codec (docs/spec/engine.md §6.5): round trips between its forms, v0 links, and RecipeInvalid naming
// every bad value. Node environment, like the CLI that bundles it.
import { describe, expect, it } from 'vitest';
import { BANDS, DEPTH, MOIRE, TOPO } from '@/effects/meta';
import { decodeParams, encodeParams, resolveParams } from './params';
import {
  encodeCode,
  encodeHash,
  parseRecipe,
  RecipeInvalid,
  recipeLayer,
  resolveRecipe,
  type Recipe,
} from './recipe';

/** The four looks v0 shipped: their links must keep decoding. */
const V0 = [DEPTH, MOIRE, BANDS, TOPO];

const RECIPES: Record<string, Recipe> = {
  'one look, default preset': { v: 1, subject: 'person', a: { look: 'moire', params: {} } },
  'a preset, edited, scene mode': {
    v: 1,
    subject: 'scene',
    a: { look: 'moire', preset: 'mono', params: { lambda: 7, ink0: '#ff00aa' } },
  },
  compose: {
    v: 1,
    subject: 'object',
    a: { look: 'topo', preset: 'accent', params: { n: 75 } },
    b: { look: 'bands', preset: 'butter_brick', params: {} },
    mode: 'multiply',
    where: 'background',
    mix: 0.35,
  },
  'compose, default blend': {
    v: 1,
    subject: 'person',
    a: { look: 'depth', params: {} },
    b: { look: 'moire', params: { style: 'radial' } },
    mix: 1,
  },
};

/** What the app does with a link: use it, or its repaired form when a value is off (as v0 decoded links). */
function openLink(text: string): Recipe | undefined {
  try {
    return parseRecipe(text);
  } catch (e) {
    if (e instanceof RecipeInvalid) return e.repaired;
    throw e;
  }
}

function problems(text: string): string[] {
  try {
    parseRecipe(text);
  } catch (e) {
    if (e instanceof RecipeInvalid) return e.problems;
    throw e;
  }
  throw new Error('parsed without problems');
}

describe('round trips json <-> hash <-> code', () => {
  it.each(Object.entries(RECIPES))('%s', (_, r) => {
    const hash = encodeHash(r);
    expect(parseRecipe(JSON.stringify(r))).toEqual(r);
    expect(parseRecipe(JSON.stringify(r, null, 2))).toEqual(r);
    expect(parseRecipe(hash)).toEqual(r);
    expect(parseRecipe(`#${hash}`)).toEqual(r);
    expect(parseRecipe(`https://example.github.io/depth-atlas/#${hash}`)).toEqual(r);
    expect(parseRecipe(encodeCode(r))).toEqual(r);
    expect(encodeCode(r)).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('writes the keys in spec order and leaves defaults out', () => {
    const keys = (r: Recipe) => [...new URLSearchParams(encodeHash(r)).keys()];
    expect(keys(RECIPES['one look, default preset'])).toEqual(['e', 'p']);
    expect(keys(RECIPES['a preset, edited, scene mode'])).toEqual(['e', 'p', 's', 'pr']);
    expect(keys(RECIPES.compose)).toEqual(['e', 'p', 's', 'pr', 'e2', 'p2', 'pr2', 'mix', 'mm', 'mw']);
    expect(keys(RECIPES['compose, default blend'])).toEqual(['e', 'p', 'e2', 'p2', 'mix']);
    const first = { v: 1, subject: 'person', a: { look: 'moire', preset: 'sunset', params: {} } } as const;
    expect(encodeHash(first)).toBe(encodeHash(RECIPES['one look, default preset']));
  });

  it('parses to the canonical form: params only where they differ from the preset, defaults left out', () => {
    const full = resolveParams(MOIRE, 'mono', { lambda: 7 });
    const r = parseRecipe(
      JSON.stringify({
        v: 1,
        subject: 'person',
        a: { look: 'moire', preset: 'mono', params: full },
        b: { look: 'topo', preset: 'mono', params: {} },
        mode: 'chroma',
        where: 'subject',
        mix: 0.5,
      }),
    );
    expect(r).toEqual({
      v: 1,
      subject: 'person',
      a: { look: 'moire', preset: 'mono', params: { lambda: 7 } },
      b: { look: 'topo', params: {} },
      mix: 0.5,
    });
    expect(recipeLayer('moire', resolveParams(MOIRE))).toEqual({ look: 'moire', params: {} });
  });

  it('resolves to full params and the blend with its defaults', () => {
    const one = resolveRecipe(RECIPES['a preset, edited, scene mode']);
    expect(one).toEqual({
      subject: 'scene',
      a: { look: 'moire', params: resolveParams(MOIRE, 'mono', { lambda: 7, ink0: '#ff00aa' }) },
    });
    const two = resolveRecipe(RECIPES['compose, default blend']);
    expect(two.blend).toEqual({ mode: 'chroma', where: 'subject', mix: 1 });
    expect(two.b?.params.style).toBe('radial');
    expect(() => resolveRecipe({ ...RECIPES.compose, mix: undefined })).toThrow(RecipeInvalid);
  });
});

describe('v0 links decode as before', () => {
  const asV0 = (text: string) => {
    const r = openLink(text);
    if (!r) return null;
    const { a, subject } = resolveRecipe(r);
    return { effect: a.look, params: a.params, subject };
  };

  it('every preset of every v0 look, and the subject mode', () => {
    for (const info of V0)
      for (const preset of info.presets) {
        const params = resolveParams(info, preset.id);
        for (const subject of ['person', 'scene', 'object'] as const) {
          const link = encodeParams(info.id, params, subject);
          expect(asV0(link), link).toEqual(decodeParams(link, V0));
          expect(asV0(`#${link}`)).toEqual(decodeParams(`#${link}`, V0));
          // a one-look recipe with full params is written exactly as v0 wrote the link
          expect(encodeHash({ v: 1, subject, a: { look: info.id, params } })).toBe(link);
        }
      }
  });

  it('edited and non-ASCII-safe values', () => {
    const link = encodeParams('moire', { ...resolveParams(MOIRE), lambda: 3.3, ink0: '#abcdef' });
    expect(asV0(link)).toEqual(decodeParams(link, V0));
  });

  it('hand-edited, hostile and broken links: RecipeInvalid, and its repaired recipe is what v0 decoded', () => {
    const links = [
      encodeParams('topo', { ...resolveParams(TOPO), majorEvery: 4.5, n: 60.4 }),
      encodeParams('moire', { lambda: 1e9, bogus: 'x', ink0: 'javascript:' }),
      'e=topo&p=%%%',
      encodeParams('topo', resolveParams(TOPO)) + '&s=martian',
    ];
    for (const link of links) {
      expect(() => parseRecipe(link), link).toThrow(RecipeInvalid);
      expect(asV0(link), link).toEqual(decodeParams(link, V0));
    }
    // no p, or an empty one: the defaults, no problem
    for (const link of ['e=topo', 'e=topo&p=']) expect(asV0(link)).toEqual(decodeParams(link, V0));
    // an unknown look has nothing to repair, as v0 returned null
    expect(asV0('e=nope&p=e30')).toBeNull();
    expect(decodeParams('e=nope&p=e30', V0)).toBeNull();
  });
});

describe('RecipeInvalid', () => {
  it('names every bad value, with the nearest valid one for numbers', () => {
    const got = problems(
      JSON.stringify({
        v: 2,
        subject: 'pets',
        a: { look: 'moire', preset: 'nope', params: { lambda: 12, Ks: 10.2, style: 'wavy' }, extra: 1 },
        b: { look: 'sparkle', params: {} },
        mode: 'screen',
        mix: 2,
        foo: true,
      }),
    );
    expect(got).toEqual([
      'foo: unknown key (known: v, subject, a, b, mode, where, mix)',
      'v: expected 1, got 2',
      'a.extra: unknown key (known: look, preset, params)',
      'a.preset: "nope" is not a preset of moire (known: sunset, mono, accent, radial, rgb, dots, woven, fringes, fringes-accent)',
      'a.params.lambda: 12 is out of range 3..10 step 0.1; nearest valid value 10',
      'a.params.Ks: 10.2 is off the step grid 4..20 step 0.5; nearest valid value 10',
      'a.params.style: expected one of classic, radial, rgb, dots, woven, fringes, got "wavy"',
      'b.look: unknown look "sparkle"',
      'subject: expected one of person, scene, object, got "pets"',
      'mix: expected a number in 0..1, got 2',
      'mode: expected one of chroma, multiply, over, got "screen"',
    ]);
  });

  it('checks the blend of a hash the same way', () => {
    const r = RECIPES.compose;
    const hash = encodeHash(r);
    expect(problems(hash.replace('mm=multiply', 'mm=screen'))).toEqual([
      'mm: expected one of chroma, multiply, over, got "screen"',
    ]);
    expect(problems(hash.replace('mix=0.35', 'mix=half'))).toEqual([
      'mix: expected a number in 0..1, got "half"',
    ]);
    expect(problems(hash.replace(/&mix=[^&]*/, ''))).toEqual([
      'mix: required with a second look (e2), a number in 0..1',
    ]);
    expect(problems(encodeHash(RECIPES['one look, default preset']) + '&mix=0.5&zz=1')).toEqual([
      'zz: unknown key (known: e, p, s, pr, e2, p2, pr2, mix, mm, mw)',
      'mix: only with a second look (e2)',
    ]);
  });

  it('a repaired compose keeps what is valid', () => {
    const hash = encodeHash(RECIPES.compose).replace('mw=background', 'mw=sky');
    const { where: _, ...noWhere } = RECIPES.compose;
    expect(openLink(hash)).toEqual(noWhere);
    const noMix = encodeHash(RECIPES.compose).replace(/&mix=[^&]*/, '');
    const { b, mode, where, mix, ...a } = RECIPES.compose;
    expect([b, mode, where, mix].every((x) => x !== undefined)).toBe(true);
    expect(openLink(noMix)).toEqual(a); // B has no weight without mix: only A is kept
  });

  it('rejects text that is no recipe', () => {
    expect(problems('')).toEqual(['empty recipe']);
    expect(problems('{ nope')).toEqual(['not valid JSON']);
    expect(() => parseRecipe('[1, 2]')).toThrow(RecipeInvalid);
    expect(() => parseRecipe('!!!')).toThrow(RecipeInvalid);
  });
});
