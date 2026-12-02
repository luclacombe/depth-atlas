import { describe, expect, it } from 'vitest';
import { encodeParams } from '@/core/params';
import { LOOKS } from '@/effects/meta';
import { presetParams } from './look';
import { fromRecipe, recipeForms, recipeFromHash, recipeFromText, toRecipe } from './recipe';
import { initialState, reducer, sceneOf, type Scene } from './state';

const look = (id: string) => LOOKS.find((l) => l.id === id)!;
const BASE = 'https://example.test/depth-atlas/';

/** Moiré (edited) + Features in multiply over the background at α 0.4, scene mode off. */
function composed(): Scene {
  let s = initialState(look('moire'));
  s = reducer(s, { type: 'pickPreset', info: look('moire'), preset: 'mono' });
  s = reducer(s, { type: 'setParam', id: 'lambda', value: 7 });
  s = reducer(s, { type: 'compose', b: look('dino') });
  s = reducer(s, { type: 'pickPreset', info: look('dino'), preset: 'shifted' });
  s = reducer(s, { type: 'blend', mode: 'multiply', where: 'background', mix: 0.4 });
  return sceneOf(s);
}

describe('recipe forms round trip', () => {
  const scenes: Record<string, Scene> = {
    'one look': sceneOf(initialState(look('topo'))),
    'one look, scene mode, edited': sceneOf(
      reducer(
        { ...initialState(look('bands')), subject: 'scene' },
        { type: 'setParam', id: 'form', value: 0.2 },
      ),
    ),
    compose: composed(),
  };
  for (const [name, scene] of Object.entries(scenes)) {
    it(`${name}: json, link and code each give the same scene back`, () => {
      const forms = recipeForms(toRecipe(scene), BASE);
      for (const text of [forms.json, forms.link, forms.code]) {
        const { recipe, problems } = recipeFromText(text);
        expect(problems).toEqual([]);
        expect(fromRecipe(recipe!, LOOKS)).toEqual(scene);
      }
      expect(fromRecipe(recipeFromHash(new URL(forms.link).hash)!, LOOKS)).toEqual(scene);
      expect(forms.cli).toBe(`npx depth-atlas render photo.jpg --recipe '${forms.code}' -o out.png`);
    });
  }

  it('the link keeps preset ids and the compose keys', () => {
    const { link } = recipeForms(toRecipe(composed()), BASE);
    const q = new URLSearchParams(new URL(link).hash.slice(1));
    expect(Object.fromEntries([...q.keys()].map((k) => [k, true]))).toMatchObject({
      e: true,
      p: true,
      pr: true,
      e2: true,
      p2: true,
      pr2: true,
      mix: true,
      mm: true,
      mw: true,
    });
    expect(q.get('mm')).toBe('multiply');
    expect(q.get('mw')).toBe('background');
  });
});

describe('v0 links', () => {
  it('open the same look and params; the preset whose params match exactly is selected', () => {
    for (const id of ['depth', 'moire', 'bands', 'topo']) {
      const info = look(id);
      for (const preset of info.presets) {
        const params = presetParams(info, preset.id);
        const scene = fromRecipe(recipeFromHash(`#${encodeParams(id, params)}`)!, LOOKS);
        expect(scene.a.look).toBe(id);
        expect(scene.a.params).toEqual(params);
        expect(presetParams(info, scene.a.preset)).toEqual(params);
      }
    }
  });

  it('s=scene and s=object come through; a bad value is repaired, not refused', () => {
    const moire = presetParams(look('moire'), 'sunset');
    expect(fromRecipe(recipeFromHash(`#${encodeParams('moire', moire)}&s=scene`)!, LOOKS).subject).toBe(
      'scene',
    );
    expect(fromRecipe(recipeFromHash(`#${encodeParams('moire', moire)}&s=object`)!, LOOKS).subject).toBe(
      'object',
    );
    const bad = recipeFromHash('#e=topo&p=%%%');
    expect(bad?.a.look).toBe('topo');
    expect(recipeFromHash('#e=nope&p=e30')).toBeUndefined();
    expect(recipeFromHash('')).toBeUndefined();
  });
});

describe('pasted text', () => {
  it('names what is wrong', () => {
    const { problems } = recipeFromText(
      '{"v":1,"subject":"person","a":{"look":"moire","params":{"lambda":"x"}}}',
    );
    expect(problems.length).toBeGreaterThan(0);
    expect(recipeFromText('hello').problems.length).toBeGreaterThan(0);
  });
});
