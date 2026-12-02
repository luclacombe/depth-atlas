// App state: one reducer (docs/spec/ui.md §3.1). The screens, the photo, the subject mode, the looks (A, and B in a
// compose) and the blend. Rendering and the engine's work are side effects of this state, never part of it.
import type { LookId, LookInfo, ParamValue } from '@/core/effects';
import type { SubjectMode } from '@/core/engine';
import type { BlendMode, BlendWhere, FieldView, Params } from '@/core/renderer';
import type { CropBox } from '@/core/signals';
import { presetParams } from './look';

export type Stage = 'home' | 'crop' | 'run' | 'editor' | 'library';
/** What the preview shows: the look, the crop, or one field (engine.md §4.4). */
export type Shown = 'output' | 'image' | FieldView;

/** One look as the user set it: the preset chip it started from and its full params. */
export interface Layer {
  look: LookId;
  preset: string;
  params: Params;
}

export interface Source {
  bitmap: ImageBitmap;
  /** Object URL of the decoded (EXIF-oriented, <= 2048 px) photo, for the cropper. */
  url: string;
}

/** Everything a recipe holds (ui.md §2.7), so a link, a paste or a declined download can set it in one step. */
export interface Scene {
  subject: SubjectMode;
  a: Layer;
  b?: Layer;
  mode: BlendMode;
  where: BlendWhere;
  mix: number;
}

export interface State extends Scene {
  stage: Stage;
  /** Where the library's back button returns to. */
  back: Stage;
  source?: Source;
  crop?: CropBox;
  /** The engine holds a photo (opened at least once): the editor can show it. */
  hasPhoto: boolean;
  field: Shown;
  selected: 'a' | 'b';
  /** The seed of the last randomise, shown so the user can repeat a draw. */
  seed?: number;
  /** Each look's last params, kept for the session (switching away and back keeps the edits). */
  memory: Record<LookId, Omit<Layer, 'look'>>;
}

export type Action =
  | { type: 'go'; stage: Stage }
  | { type: 'loaded'; source: Source; crop: CropBox }
  | { type: 'cropChanged'; crop: CropBox }
  | { type: 'photoReady' }
  | { type: 'pickLook'; info: LookInfo; layer?: 'a' | 'b' }
  | { type: 'pickPreset'; info: LookInfo; preset: string }
  | { type: 'setParam'; id: string; value: ParamValue }
  /** Randomise (with its seed) or Reset: the selected layer's params, its preset kept. */
  | { type: 'setParams'; params: Params; seed?: number }
  | { type: 'subject'; subject: SubjectMode }
  | { type: 'compose'; b?: LookInfo }
  | { type: 'blend'; mode?: BlendMode; where?: BlendWhere; mix?: number }
  | { type: 'field'; field: Shown }
  | { type: 'select'; layer: 'a' | 'b' }
  | { type: 'scene'; scene: Scene };

/** A look at its remembered params, else at its first preset. */
function layerFor(s: State, info: LookInfo): Layer {
  const kept = s.memory[info.id];
  if (kept) return { look: info.id, ...kept };
  const preset = info.presets[0].id;
  return { look: info.id, preset, params: presetParams(info, preset) };
}

const remember = (s: State, l: Layer | undefined): State['memory'] =>
  l ? { ...s.memory, [l.look]: { preset: l.preset, params: l.params } } : s.memory;

/** The selected layer with a change applied (B only while composing). */
function editLayer(s: State, change: (l: Layer) => Layer): State {
  if (s.selected === 'b' && s.b) return { ...s, b: change(s.b) };
  return { ...s, a: change(s.a) };
}

export function initialState(first: LookInfo, scene?: Scene): State {
  const preset = first.presets[0].id;
  return {
    stage: 'home',
    back: 'home',
    hasPhoto: false,
    subject: 'person',
    a: { look: first.id, preset, params: presetParams(first, preset) },
    mode: 'chroma',
    where: 'subject',
    mix: 1,
    field: 'output',
    selected: 'a',
    memory: {},
    ...scene,
  };
}

export function reducer(s: State, a: Action): State {
  switch (a.type) {
    case 'go':
      return { ...s, stage: a.stage, back: a.stage === 'library' ? s.stage : s.back };
    case 'loaded':
      return { ...s, stage: 'crop', source: a.source, crop: a.crop };
    case 'cropChanged':
      return { ...s, crop: a.crop };
    case 'photoReady':
      return { ...s, stage: 'editor', hasPhoto: true };
    case 'pickLook': {
      const layer = a.layer ?? (s.b ? s.selected : 'a');
      const current = layer === 'b' ? s.b : s.a;
      if (current?.look === a.info.id) return { ...s, selected: layer };
      const memory = remember(s, current);
      const next = layerFor({ ...s, memory }, a.info);
      return { ...s, memory, selected: layer, seed: undefined, [layer]: next };
    }
    case 'pickPreset':
      return editLayer({ ...s, seed: undefined }, (l) => ({
        ...l,
        preset: a.preset,
        params: presetParams(a.info, a.preset),
      }));
    case 'setParam':
      return editLayer(s, (l) =>
        l.params[a.id] === a.value ? l : { ...l, params: { ...l.params, [a.id]: a.value } },
      );
    case 'setParams':
      return editLayer({ ...s, seed: a.seed }, (l) => ({ ...l, params: a.params }));
    case 'subject':
      return { ...s, subject: a.subject };
    case 'compose': {
      if (!a.b) return { ...s, b: undefined, selected: 'a', memory: remember(s, s.b) };
      return { ...s, b: layerFor(s, a.b), selected: 'b' };
    }
    case 'blend':
      return {
        ...s,
        mode: a.mode ?? s.mode,
        where: a.where ?? s.where,
        mix: a.mix === undefined ? s.mix : Math.min(1, Math.max(0, a.mix)),
      };
    case 'field':
      return { ...s, field: a.field };
    case 'select':
      return s.b || a.layer === 'a' ? { ...s, selected: a.layer } : s;
    case 'scene':
      return {
        ...s,
        ...a.scene,
        selected: a.scene.b ? s.selected : 'a',
        // the looks being replaced keep their params, as when picking another look
        memory: remember({ ...s, memory: remember(s, s.a) }, s.b),
        seed: undefined,
      };
  }
}

/** The selected layer (A outside a compose). */
export const selectedLayer = (s: Pick<State, 'a' | 'b' | 'selected'>): Layer =>
  s.selected === 'b' && s.b ? s.b : s.a;

/** The scene part of the state: what a recipe holds. */
export const sceneOf = (s: Scene): Scene => ({
  subject: s.subject,
  a: s.a,
  b: s.b,
  mode: s.mode,
  where: s.where,
  mix: s.mix,
});
