// The editor's scene as a recipe and back (docs/spec/ui.md §2.7, §3.4), through the codec in core/recipe.ts: the
// panel's four forms, the address bar, and links from older versions.
import type { LookInfo } from '@/core/effects';
import {
  encodeCode,
  encodeHash,
  parseRecipe,
  recipeLayer,
  RecipeInvalid,
  resolveRecipe,
  type Recipe,
} from '@/core/recipe';
import { matchPreset } from './look';
import type { Layer, Scene } from './state';

export function toRecipe(s: Scene): Recipe {
  const layer = (l: Layer) => recipeLayer(l.look, l.params, l.preset);
  const r: Recipe = { v: 1, subject: s.subject, a: layer(s.a) };
  if (!s.b) return r;
  r.b = layer(s.b);
  // canonical, as parseRecipe returns it: defaults left out
  if (s.mode !== 'chroma') r.mode = s.mode;
  if (s.where !== 'subject') r.where = s.where;
  r.mix = s.mix;
  return r;
}

/** The scene a recipe draws. Without a preset id (v0 links), a preset whose params match exactly is selected. */
export function fromRecipe(r: Recipe, looks: LookInfo[]): Scene {
  const { a, b, blend, subject } = resolveRecipe(r);
  const layer = (l: { look: string; params: Layer['params'] }, preset: string | undefined): Layer => {
    const info = looks.find((x) => x.id === l.look)!;
    return {
      look: l.look,
      params: l.params,
      preset: preset ?? matchPreset(info, l.params) ?? info.presets[0].id,
    };
  };
  return {
    subject,
    a: layer(a, r.a.preset),
    b: b && layer(b, r.b?.preset),
    mode: blend?.mode ?? 'chroma',
    where: blend?.where ?? 'subject',
    mix: blend?.mix ?? 1,
  };
}

/** The four forms of the recipe panel (ui.md §2.7); `cli` uses the local package's `render --recipe` (D5). */
export function recipeForms(r: Recipe, base: string) {
  const hash = encodeHash(r);
  const code = encodeCode(r);
  return {
    json: JSON.stringify(r, null, 2),
    link: `${base}#${hash}`,
    code,
    cli: `npx depth-atlas render photo.jpg --recipe '${code}' -o out.png`,
  };
}

/**
 * A recipe from the address bar: leniently, as v0 read its links (a bad value is dropped, snapped or set to its
 * default, so an old link still opens). Undefined when the hash holds no usable look.
 */
export function recipeFromHash(hash: string): Recipe | undefined {
  const h = hash.replace(/^#/, '');
  if (!h) return undefined;
  try {
    return parseRecipe(h);
  } catch (e) {
    return e instanceof RecipeInvalid ? e.repaired : undefined;
  }
}

/** A recipe pasted by the user in any of the four forms: strict, so the panel can name what is wrong. */
export function recipeFromText(text: string): { recipe?: Recipe; problems: string[] } {
  try {
    return { recipe: parseRecipe(text), problems: [] };
  } catch (e) {
    if (e instanceof RecipeInvalid) return { recipe: e.repaired, problems: e.problems };
    return { problems: [e instanceof Error ? e.message : String(e)] };
  }
}
