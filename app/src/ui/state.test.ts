import { describe, expect, it } from 'vitest';
import { LOOKS } from '@/effects/meta';
import { presetParams } from './look';
import { initialState, reducer, sceneOf, selectedLayer, type Action, type State } from './state';

const look = (id: string) => LOOKS.find((l) => l.id === id)!;
const MOIRE = look('moire');
const TOPO = look('topo');
const DINO = look('dino');
const run = (s: State, ...actions: Action[]) => actions.reduce(reducer, s);

describe('reducer', () => {
  it('starts on home, person mode, the start look at its first preset', () => {
    const s = initialState(MOIRE);
    expect(s).toMatchObject({ stage: 'home', subject: 'person', selected: 'a', hasPhoto: false });
    expect(s.a).toEqual({ look: 'moire', preset: 'sunset', params: presetParams(MOIRE, 'sunset') });
  });

  it('a look keeps its edits for the session when the user switches away and back', () => {
    const s = run(
      initialState(MOIRE),
      { type: 'setParam', id: 'lambda', value: 9 },
      { type: 'pickLook', info: TOPO },
      { type: 'pickLook', info: MOIRE },
    );
    expect(s.a.params.lambda).toBe(9);
  });

  it('a preset replaces the params; randomise keeps the preset and records its seed', () => {
    let s = run(initialState(MOIRE), { type: 'pickPreset', info: MOIRE, preset: 'mono' });
    expect(s.a).toEqual({ look: 'moire', preset: 'mono', params: presetParams(MOIRE, 'mono') });
    s = run(s, { type: 'setParams', params: { ...s.a.params, lambda: 7 }, seed: 1234 });
    expect(s.a.preset).toBe('mono');
    expect(s.seed).toBe(1234);
    expect(run(s, { type: 'pickPreset', info: MOIRE, preset: 'sunset' }).seed).toBeUndefined();
  });

  it('compose adds B and selects it; edits go to the selected layer; Single look keeps A', () => {
    let s = run(initialState(MOIRE), { type: 'compose', b: DINO });
    expect(s.b?.look).toBe('dino');
    expect(s.selected).toBe('b');
    s = run(s, { type: 'setParam', id: 'hue', value: 90 });
    expect(s.b?.params.hue).toBe(90);
    expect(s.a.params.hue).toBeUndefined();
    s = run(s, { type: 'select', layer: 'a' }, { type: 'pickLook', info: TOPO });
    expect([s.a.look, s.b?.look]).toEqual(['topo', 'dino']);
    s = run(s, { type: 'compose' });
    expect(s.b).toBeUndefined();
    expect(s.selected).toBe('a');
    expect(selectedLayer(s).look).toBe('topo');
  });

  it('blend: mode and where set, α clamped to 0..1', () => {
    const s = run(initialState(MOIRE), { type: 'blend', mode: 'over', where: 'all', mix: 2 });
    expect([s.mode, s.where, s.mix]).toEqual(['over', 'all', 1]);
    expect(run(s, { type: 'blend', mix: -1 }).mix).toBe(0);
  });

  it('selecting B outside a compose does nothing', () => {
    const s = initialState(MOIRE);
    expect(run(s, { type: 'select', layer: 'b' })).toBe(s);
  });

  it('a scene (a link, a paste, a declined download) replaces looks, mode and blend at once', () => {
    const scene = {
      ...sceneOf(initialState(TOPO)),
      subject: 'scene' as const,
      b: { look: 'dino', preset: 'default', params: presetParams(DINO, DINO.presets[0].id) },
      mix: 0.5,
    };
    const s = run(
      initialState(MOIRE),
      { type: 'setParam', id: 'lambda', value: 9 },
      { type: 'scene', scene },
    );
    expect(sceneOf(s)).toEqual(scene);
    // the replaced look kept its edit
    expect(run(s, { type: 'select', layer: 'a' }, { type: 'pickLook', info: MOIRE }).a.params.lambda).toBe(9);
  });

  it('the library remembers where it was opened from', () => {
    const s = run(initialState(MOIRE), { type: 'go', stage: 'editor' }, { type: 'go', stage: 'library' });
    expect(s.back).toBe('editor');
  });
});
