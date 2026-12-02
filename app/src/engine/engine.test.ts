// The engine against fakes of its three dependencies (docs/spec/engine.md §5 Tests). Each fake keeps a call log,
// so the tests read as "what ran, and what reached the renderer".
import { describe, expect, it, vi } from 'vitest';
import type { Engine, SubjectMode } from '@/core/engine';
import type { ModelState, ModelStore, VariantRef } from '@/core/models';
import {
  FieldsMissing,
  type Blend,
  type EngineRenderer,
  type FieldGroup,
  type FieldView,
  type Layer,
} from '@/core/renderer';
import { REF_SIZE, type RawSignals } from '@/core/signals';
import {
  Cancelled,
  ModelLoadFailed,
  ModelNotInstalled,
  type Progress,
  type SignalsApi,
  type Task,
  type TaskOutputs,
} from '@/core/signals-api';
import { LOOKS } from '@/effects/meta';
import { createEngine } from './engine';
import type { Backend, Catalogue, CatalogueEntry, Device } from './models';

// Looks with each kind of need; the real ones arrive over M6.
vi.mock('@/effects/meta', () => ({
  LOOKS: (
    [
      ['plain', []],
      ['ink', ['edges']],
      ['dino', ['dino']],
      ['mixed', ['relief', 'edges']],
    ] as const
  ).map(([id, fields]) => ({ id, fields: [...fields] })),
}));

const N = REF_SIZE;
const filled = (v: number) => new Float32Array(N * N).fill(v);
const OUTPUTS: TaskOutputs = {
  depth: filled(0.5),
  'mask-person': filled(1),
  'mask-object': filled(0), // nothing found
  edges: filled(0.25),
  features: { grid: 37, dims: 384, data: new Float32Array(37 * 37 * 384) },
};
const CROP = new Uint8ClampedArray(N * N * 4).fill(7);
const flush = () => new Promise((r) => setTimeout(r, 0));
const noop = () => {};
const STAGE = {
  depth: 'depth',
  'mask-person': 'mask',
  'mask-object': 'mask',
  edges: 'edges',
  features: 'features',
} as const;

class FakeSignals implements SignalsApi {
  calls: { task: Task; signal?: AbortSignal }[] = [];
  finished: Task[] = [];
  backend: Backend = 'webgpu';
  errors = new Map<Task, Error>();
  private gates = new Map<Task, Promise<void>>();

  /** Holds every later run of `task` until the returned function is called. */
  hold(task: Task): () => void {
    let release = noop;
    this.gates.set(task, new Promise<void>((r) => (release = r)));
    return () => {
      this.gates.delete(task);
      release();
    };
  }

  ran = () => this.calls.map((c) => c.task);
  decode = () => Promise.reject(new Error('unused'));
  compute = () => Promise.reject(new Error('unused'));
  crop = async () => CROP;

  async run<T extends Task>(
    task: T,
    _image: Uint8ClampedArray,
    onProgress: (p: Progress) => void,
    signal?: AbortSignal,
  ) {
    this.calls.push({ task, signal });
    if (task === 'depth') onProgress({ stage: 'backend', backend: this.backend });
    await this.gates.get(task);
    const error = this.errors.get(task);
    if (error) throw error;
    onProgress({ stage: STAGE[task], done: true });
    this.finished.push(task);
    return OUTPUTS[task];
  }
}

class FakeRenderer implements EngineRenderer {
  log: string[] = [];
  raw: RawSignals | undefined;
  groups = new Set<FieldGroup>();
  inputs = new Map<FieldGroup, unknown>();

  async setSignals(raw: RawSignals) {
    this.log.push('setSignals');
    this.groups.clear(); // drops every group, as the real renderer does
    this.raw = raw;
    await flush();
    return { subjectFound: raw.mask.some((m) => m > 0.5) };
  }

  gate: Promise<void> | undefined; // set to hold every addFields until it resolves

  async addFields(group: FieldGroup, input: unknown) {
    this.log.push(`add ${group}`);
    await flush();
    await this.gate;
    this.inputs.set(group, input);
    this.groups.add(group);
  }

  hasFields = (g: FieldGroup) => this.groups.has(g);

  /** FieldsMissing for the first look (in order) that reads a group not added, as the real renderer. */
  private check(looks: string[]) {
    for (const look of looks) {
      const missing = LOOKS.find((l) => l.id === look)!.fields.filter((g) => !this.groups.has(g));
      if (missing.length) throw new FieldsMissing(look, missing);
    }
  }

  render(look: string) {
    this.check([look]);
    this.log.push(`render ${look}`);
  }

  render2(a: Layer, b: Layer, blend: Blend) {
    this.check([a.look, b.look]);
    this.log.push(`render2 ${a.look} ${b.look} ${blend.mode} ${blend.where} ${blend.mix}`);
  }

  /** The base views once a photo is in, plus the views of the groups added (§4.4). */
  fieldViews(): FieldView[] {
    if (!this.raw) return [];
    const groups = { edges: 'edges', dino: 'dino', fourier: 'spectrum' } as const;
    const extra = Object.entries(groups).filter(([g]) => this.groups.has(g as FieldGroup));
    return ['depth', 'eq', 'mask', 'normals', ...extra.map(([, v]) => v)];
  }

  drawField(view: FieldView) {
    if (!this.fieldViews().includes(view)) return false;
    this.log.push(`field ${view}`);
    return true;
  }

  /** WEBGL_lose_context and back: base fields restored, every group dropped (§4.3). */
  loseContext = () => this.groups.clear();
  toBitmap = async (size: number, layer?: 'a' | 'b') => {
    this.log.push(`toBitmap ${size} ${layer ?? 'c'}`);
    return {} as ImageBitmap;
  };
  exportPNG = () => Promise.reject(new Error('unused'));
  dispose = noop;
  count = (entry: string) => this.log.filter((l) => l === entry).length;
}

class FakeStore implements ModelStore {
  states = new Map<string, ModelState>(); // `${model}/${variant}`, ready when absent from the map
  downloads: VariantRef[] = [];
  state = async (r: VariantRef) => this.states.get(`${r.model}/${r.variant}`) ?? { kind: 'ready' as const };
  download = async (r: VariantRef) => {
    this.downloads.push(r);
    this.states.set(`${r.model}/${r.variant}`, { kind: 'ready' });
  };
  cancel = noop;
  read = () => Promise.reject(new Error('unused'));
  remove = async () => {};
  dismiss = noop;
  usedBytes = async () => 0;
  onChange = () => noop;
}

// A catalogue with the spec's sizes (§7.1), fixed here so the tests do not follow files.json.
type Variant = CatalogueEntry['variants'][number];
const v = (backend: Backend, mb: number, requires?: 'shader-f16'): Variant => ({
  backend,
  requires,
  file: { bytes: mb * 1e6 },
});
const ENTRIES: Record<Task, CatalogueEntry> = {
  depth: {
    id: 'da-v2-small',
    label: 'DA-V2 Small',
    tier: 'web-default',
    variants: [v('webgpu', 99.1), v('wasm', 49.6)],
  },
  'mask-person': {
    id: 'modnet',
    label: 'MODNet',
    tier: 'web-default',
    variants: [v('webgpu', 13, 'shader-f16'), v('webgpu', 26), v('wasm', 13)],
  },
  'mask-object': {
    id: 'birefnet-lite',
    label: 'BiRefNet_lite',
    tier: 'web-optional',
    variants: [v('webgpu', 114.8, 'shader-f16'), v('wasm', 98.5)],
  },
  edges: { id: 'teed', label: 'TEED', tier: 'web-default', variants: [v('webgpu', 0.2), v('wasm', 0.2)] },
  features: {
    id: 'dinov2-small',
    label: 'DINOv2-small',
    tier: 'web-optional',
    variants: [v('webgpu', 44.4, 'shader-f16'), v('webgpu', 88.5), v('wasm', 44.4)],
  },
};
const catalogue: Catalogue = {
  modelFor: (task) => ENTRIES[task],
  pickVariant(entry, backend, shaderF16) {
    const i = entry.variants.findIndex((x) => x.backend === backend && (!x.requires || shaderF16));
    return i < 0 ? undefined : i;
  },
};

function setup(device: Device = { backend: 'webgpu', shaderF16: true }) {
  const signals = new FakeSignals();
  const renderer = new FakeRenderer();
  const store = new FakeStore();
  const engine = createEngine(
    {} as HTMLCanvasElement,
    { signals, store, createRenderer: () => renderer },
    { catalogue, device: async () => device },
  );
  return { signals, renderer, store, engine };
}

const photo = (engine: Engine, subject: SubjectMode = 'person', signal?: AbortSignal) =>
  engine.setPhoto({} as ImageBitmap, { x: 0, y: 0, size: N }, subject, noop, signal);

describe('setPhoto and setSubject', () => {
  it('derives the base fields from the crop, depth and the mode mask', async () => {
    const { signals, renderer, engine } = setup();
    expect(await photo(engine)).toEqual({ subjectFound: true });
    expect(signals.ran()).toEqual(['depth', 'mask-person']);
    expect(renderer.log).toEqual(['setSignals']);
    expect(renderer.raw).toMatchObject({
      size: N,
      image: CROP,
      depth: OUTPUTS.depth,
      mask: OUTPUTS['mask-person'],
    });
    expect(engine.subject).toBe('person');
  });

  it('scene mode runs no mask model: the mask is 1 everywhere', async () => {
    const { signals, renderer, engine } = setup();
    expect(await photo(engine, 'scene')).toEqual({ subjectFound: true });
    expect(signals.ran()).toEqual(['depth']);
    expect(renderer.raw!.mask.every((m) => m === 1)).toBe(true);
    expect(renderer.raw!.meta.maskModel).toBe('none');
  });

  it('passes subjectFound through from derive', async () => {
    const { engine } = setup();
    expect(await photo(engine, 'object')).toEqual({ subjectFound: false });
  });

  it('a mode change runs only the missing mask, re-derives and drops every group', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    await engine.prepare('ink', noop);
    expect(renderer.groups).toEqual(new Set(['edges']));

    await engine.setSubject('scene', noop);
    expect(renderer.groups.size).toBe(0);
    await engine.setSubject('object', noop);
    await engine.setSubject('person', noop); // its mask is cached
    expect(signals.ran()).toEqual(['depth', 'mask-person', 'edges', 'mask-object']);
    expect(renderer.count('setSignals')).toBe(4);

    await engine.prepare('ink', noop); // edges come from the cache
    expect(signals.ran()).toHaveLength(4);
    expect(renderer.groups).toEqual(new Set(['edges']));
  });

  it('a switch back to the mode the renderer still holds re-derives nothing', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    await engine.prepare('ink', noop);
    signals.errors.set('mask-object', new ModelNotInstalled('birefnet-lite', 114.8e6));
    await expect(engine.setSubject('object', noop)).rejects.toBeInstanceOf(ModelNotInstalled);
    expect(engine.subject).toBe('object');

    await engine.setSubject('person', noop);
    expect(renderer.count('setSignals')).toBe(1);
    expect(renderer.groups).toEqual(new Set(['edges'])); // still valid: same photo, same mode
  });

  it('a new photo replaces every cached output', async () => {
    const { signals, engine } = setup();
    await photo(engine);
    await engine.prepare('ink', noop);
    await photo(engine);
    await engine.prepare('ink', noop);
    expect(signals.ran()).toEqual(['depth', 'mask-person', 'edges', 'depth', 'mask-person', 'edges']);
  });

  it('another mode asked for while setPhoto runs supersedes it', async () => {
    const { signals, renderer, engine } = setup();
    const release = signals.hold('depth');
    const set = photo(engine);
    const scene = engine.setSubject('scene', noop);
    release();
    await expect(set).rejects.toBeInstanceOf(Cancelled);
    expect(await scene).toEqual({ subjectFound: true });
    expect(renderer.log).toEqual(['setSignals']);
    expect(renderer.raw!.meta.maskModel).toBe('none');
    expect(signals.ran()).toEqual(['depth', 'mask-person']); // the person mask still finished, and is cached
  });

  it('setSubject needs a photo', async () => {
    const { engine } = setup();
    await expect(engine.setSubject('scene', noop)).rejects.toThrow(/no photo/);
  });
});

describe('prepare', () => {
  it('adds only the groups the look reads and the renderer lacks', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    await engine.prepare('plain', noop);
    expect(renderer.log).toEqual(['setSignals']);

    await engine.prepare('mixed', noop);
    expect(renderer.log).toEqual(['setSignals', 'add relief', 'add edges']);
    expect(renderer.inputs.get('relief')).toBeUndefined();
    expect(renderer.inputs.get('edges')).toBe(OUTPUTS.edges);

    await engine.prepare('ink', noop); // edges already there
    await engine.prepare('dino', noop);
    expect(renderer.log.slice(3)).toEqual(['add dino']);
    expect(renderer.inputs.get('dino')).toBe(OUTPUTS.features);
    expect(signals.ran()).toEqual(['depth', 'mask-person', 'edges', 'features']);
  });

  it('waits for the photo it was called after', async () => {
    const { renderer, engine } = setup();
    const set = photo(engine);
    await engine.prepare('ink', noop);
    await set;
    expect(renderer.log).toEqual(['setSignals', 'add edges']);
  });

  it('a prepare for another look waits for the one running', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    const release = signals.hold('edges');
    const ink = engine.prepare('ink', noop);
    const dino = engine.prepare('dino', noop);
    await flush();
    expect(signals.ran()).not.toContain('features');
    release();
    await Promise.all([ink, dino]);
    expect(renderer.log).toEqual(['setSignals', 'add edges', 'add dino']);
  });

  it('never runs the same task twice at once', async () => {
    const { signals, renderer, engine } = setup();
    const releaseDepth = signals.hold('depth');
    const set = photo(engine);
    const again = engine.setSubject('person', noop); // same photo and mode: joins the runs in flight
    releaseDepth();
    await Promise.all([set, again]);
    expect(renderer.count('setSignals')).toBe(1);

    const releaseEdges = signals.hold('edges');
    const first = new AbortController();
    const ink = engine.prepare('ink', noop, first.signal);
    await flush();
    first.abort();
    await expect(ink).rejects.toBeInstanceOf(Cancelled);
    const mixed = engine.prepare('mixed', noop); // needs edges too: joins the run still going
    await flush();
    expect(renderer.log).toContain('add relief'); // the aborted prepare no longer holds the queue
    releaseEdges();
    await mixed;
    expect(signals.ran()).toEqual(['depth', 'mask-person', 'edges']);
  });

  it('FieldsMissing until prepare, and again after a context loss, recomputed from cached outputs', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    engine.render('plain', {});
    expect(() => engine.render('ink', {})).toThrow(FieldsMissing);
    await engine.prepare('ink', noop);
    engine.render('ink', {});

    renderer.loseContext();
    expect(() => engine.render('ink', {})).toThrow(FieldsMissing);
    await engine.prepare('ink', noop);
    engine.render('ink', {});
    expect(signals.ran()).toEqual(['depth', 'mask-person', 'edges']);
    expect(renderer.count('add edges')).toBe(2);
  });

  it('rejects an unknown look and a call before any photo', async () => {
    const { engine } = setup();
    await expect(engine.prepare('nope', noop)).rejects.toThrow(/unknown look/);
    await expect(engine.prepare('ink', noop)).rejects.toThrow(/no photo/);
  });

  it('reports each group and model step', async () => {
    const { engine } = setup();
    await photo(engine);
    const seen: string[] = [];
    await engine.prepare('ink', (p) =>
      seen.push(`${p.stage} ${'group' in p ? p.group : ''} ${'done' in p ? p.done : ''}`),
    );
    expect(seen).toEqual(['edges  true', 'fields edges false', 'fields edges true']);
  });
});

// The engine passes these straight to the renderer (§5): the fake stands in for the renderer's contract, so these
// tests check what the engine adds (prepare both looks, never prepare for a view); the real listing and drawing are
// tested in Playwright (tests/engine/views-compose.spec.ts).
describe('compose and field views (M8)', () => {
  const layer = (look: string): Layer => ({ look, params: {} });
  const blend: Blend = { mode: 'multiply', where: 'background', mix: 0.5 };

  it('render2 throws FieldsMissing naming the look not prepared, then draws once both are', async () => {
    const { renderer, engine } = setup();
    await photo(engine);
    await engine.prepare('ink', noop);
    let error: unknown;
    try {
      engine.render2(layer('ink'), layer('dino'), blend);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(FieldsMissing);
    expect(error).toMatchObject({ look: 'dino', groups: ['dino'] });
    // B alone was prepared: A is named
    expect(() => engine.render2(layer('mixed'), layer('ink'), blend)).toThrow('mixed needs relief');

    await engine.prepare('dino', noop);
    engine.render2(layer('ink'), layer('dino'), blend);
    expect(renderer.log.at(-1)).toBe('render2 ink dino multiply background 0.5');
    // the union of both looks' groups is on the renderer; nothing else was added
    expect([...renderer.groups].sort()).toEqual(['dino', 'edges']);
  });

  it('render2 after a context loss: FieldsMissing until both looks are prepared again', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    await engine.prepare('ink', noop);
    await engine.prepare('dino', noop);
    engine.render2(layer('ink'), layer('dino'), blend);
    renderer.loseContext();
    expect(() => engine.render2(layer('ink'), layer('dino'), blend)).toThrow(FieldsMissing);
    await engine.prepare('ink', noop);
    await engine.prepare('dino', noop);
    engine.render2(layer('ink'), layer('dino'), blend);
    expect(signals.ran()).toEqual(['depth', 'mask-person', 'edges', 'features']); // from cached outputs
  });

  it('field views: none before a photo, the base views after, a group view once its group is computed', async () => {
    const { signals, renderer, engine } = setup();
    expect(engine.fieldViews()).toEqual([]);
    expect(engine.renderField('depth')).toBe(false);
    await photo(engine);
    expect(engine.fieldViews()).toEqual(['depth', 'eq', 'mask', 'normals']);
    expect(engine.renderField('edges')).toBe(false); // never prepares a group to show it
    expect(signals.ran()).toEqual(['depth', 'mask-person']);
    await engine.prepare('ink', noop);
    expect(engine.fieldViews()).toEqual(['depth', 'eq', 'mask', 'normals', 'edges']);
    expect(engine.renderField('edges')).toBe(true);
    expect(renderer.log.at(-1)).toBe('field edges');
  });

  it('toBitmap passes the layer through', async () => {
    const { renderer, engine } = setup();
    await engine.toBitmap(256, 'a');
    await engine.toBitmap(128);
    expect(renderer.log).toEqual(['toBitmap 256 a', 'toBitmap 128 c']);
  });
});

describe('cancellation', () => {
  it('an abort detaches only its caller: the run finishes, is cached, and nothing else is derived', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    const release = signals.hold('edges');
    const ac = new AbortController();
    const progress = vi.fn();
    const ink = engine.prepare('ink', progress, ac.signal);
    await flush();
    ac.abort();
    await expect(ink).rejects.toBeInstanceOf(Cancelled); // at once, while edges still runs
    release();
    await flush();
    await flush();
    expect(renderer.log).toEqual(['setSignals']); // the caller's own derive step was skipped
    expect(progress).not.toHaveBeenCalled();

    await engine.prepare('ink', noop);
    expect(signals.ran()).toEqual(['depth', 'mask-person', 'edges']); // cached, not run again
    expect(renderer.groups).toEqual(new Set(['edges']));
  });

  it('a cancelled setPhoto only detaches its caller: the engine still gets that photo ready', async () => {
    const { signals, renderer, engine } = setup();
    const release = signals.hold('depth');
    const ac = new AbortController();
    const set = photo(engine, 'person', ac.signal);
    ac.abort();
    await expect(set).rejects.toBeInstanceOf(Cancelled); // at once, while depth still runs
    release();
    await engine.prepare('ink', noop); // waits for that base: nobody is left stuck
    expect(signals.ran()).toEqual(['depth', 'mask-person', 'edges']);
    expect(renderer.log).toEqual(['setSignals', 'add edges']);
  });

  it('a cancelled setSubject still moves the engine to that mode', async () => {
    const { renderer, engine } = setup();
    await photo(engine);
    const ac = new AbortController();
    const scene = engine.setSubject('scene', noop, ac.signal);
    ac.abort();
    await expect(scene).rejects.toBeInstanceOf(Cancelled);
    await engine.prepare('plain', noop);
    expect(engine.subject).toBe('scene');
    expect(renderer.raw!.meta.maskModel).toBe('none');
  });

  it('an older prepare stops waiting as soon as another mode is asked for', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    signals.hold('features'); // never released: the run is slow
    const dino = engine.prepare('dino', noop);
    await flush();
    const scene = engine.setSubject('scene', noop);
    await expect(dino).rejects.toBeInstanceOf(Cancelled);
    await scene;
    await engine.prepare('ink', noop); // does not wait for the features run
    expect(renderer.log).toEqual(['setSignals', 'setSignals', 'add edges']);
  });

  it('a prepare left behind by a mode switch starts no more model runs', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    signals.errors.set('edges', new ModelLoadFailed('teed')); // would be an unhandled rejection if it ran
    let release = noop;
    renderer.gate = new Promise((r) => (release = r));
    const mixed = engine.prepare('mixed', noop);
    const outcome = mixed.catch((e: unknown) => e);
    await vi.waitFor(() => expect(renderer.log).toContain('add relief')); // held there
    const object = engine.setSubject('object', noop);
    const back = engine.setSubject('person', noop); // the renderer still holds person: nothing to derive
    release();
    await expect(object).rejects.toBeInstanceOf(Cancelled);
    await back;
    expect(await outcome).toBeInstanceOf(Cancelled);
    expect(signals.ran()).not.toContain('edges');
  });

  it('a new photo while setPhoto runs supersedes it', async () => {
    const { signals, renderer, engine } = setup();
    const release = signals.hold('depth');
    const first = photo(engine);
    const second = photo(engine);
    release();
    await expect(first).rejects.toBeInstanceOf(Cancelled);
    await second;
    expect(renderer.log).toEqual(['setSignals']);
  });

  it('a new photo makes older results stale without stopping them', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    const release = signals.hold('edges');
    const oldInk = engine.prepare('ink', noop);
    await flush();
    const newPhoto = photo(engine); // edges for the old photo still runs (held)
    await expect(oldInk).rejects.toBeInstanceOf(Cancelled);
    await newPhoto;
    release();
    await flush();
    expect(signals.finished).toContain('edges'); // the old run finished
    expect(renderer.log).toEqual(['setSignals', 'setSignals']); // but never reached the renderer
    // runs never get an AbortSignal, so their downloads go on too
    expect(signals.calls.every((c) => c.signal === undefined)).toBe(true);
  });

  it('an already aborted signal changes nothing', async () => {
    const { signals, engine } = setup();
    const ac = new AbortController();
    ac.abort();
    await expect(photo(engine, 'scene', ac.signal)).rejects.toBeInstanceOf(Cancelled);
    expect(engine.subject).toBe('person');
    expect(signals.ran()).toEqual([]);
  });
});

describe('errors', () => {
  it('a failed lazy task leaves the photo intact and runs again on retry', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    signals.errors.set('features', new ModelNotInstalled('dinov2-small', 44.4e6));
    await expect(engine.prepare('dino', noop)).rejects.toBeInstanceOf(ModelNotInstalled);
    engine.render('plain', {}); // the base fields are untouched

    signals.errors.clear(); // the user downloaded it
    await engine.prepare('dino', noop);
    expect(signals.ran()).toEqual(['depth', 'mask-person', 'features', 'features']);
    expect(renderer.groups).toEqual(new Set(['dino']));
  });
});

describe('failed base and dispose', () => {
  it('prepare tries a failed base again, once its model is there', async () => {
    const { signals, renderer, engine } = setup();
    await photo(engine);
    signals.errors.set('mask-object', new ModelNotInstalled('birefnet-lite', 114.8e6));
    await expect(engine.setSubject('object', noop)).rejects.toBeInstanceOf(ModelNotInstalled);
    await expect(engine.prepare('plain', noop)).rejects.toBeInstanceOf(ModelNotInstalled);

    signals.errors.clear(); // the user downloaded it
    await engine.prepare('plain', noop);
    expect(renderer.raw!.mask).toBe(OUTPUTS['mask-object']);
  });

  it('dispose drops work in flight and refuses new calls', async () => {
    const { signals, renderer, engine } = setup();
    const release = signals.hold('depth');
    const set = photo(engine);
    engine.dispose();
    release();
    await expect(set).rejects.toBeInstanceOf(Cancelled);
    expect(renderer.log).toEqual([]);
    await expect(photo(engine)).rejects.toThrow(/disposed/);
  });
});

describe('readiness', () => {
  const absent = (store: FakeStore, ...keys: string[]) =>
    keys.forEach((k) => store.states.set(k, { kind: 'absent' }));

  it('lists every model still to download before a photo, and never downloads', async () => {
    const { signals, store, engine } = setup();
    absent(store, 'da-v2-small/0', 'modnet/0', 'dinov2-small/0');
    expect(await engine.readiness({ look: 'dino' })).toEqual({
      ready: false,
      downloads: [
        { model: 'da-v2-small', variant: 0, label: 'DA-V2 Small', bytes: 99.1e6, optional: false },
        { model: 'modnet', variant: 0, label: 'MODNet', bytes: 13e6, optional: false },
        { model: 'dinov2-small', variant: 0, label: 'DINOv2-small', bytes: 44.4e6, optional: true },
      ],
    });
    expect(signals.ran()).toEqual([]);
    expect(store.downloads).toEqual([]);
  });

  it('is ready once the look is prepared; outputs on hand need no model', async () => {
    const { store, engine } = setup();
    await photo(engine);
    absent(store, 'da-v2-small/0', 'modnet/0', 'teed/0');
    expect(await engine.readiness({})).toEqual({ ready: true, downloads: [] });
    expect(await engine.readiness({ look: 'ink' })).toMatchObject({
      ready: false,
      downloads: [{ model: 'teed' }],
    });
    store.states.clear();
    await engine.prepare('ink', noop);
    expect(await engine.readiness({ look: 'ink' })).toEqual({ ready: true, downloads: [] });
    expect(await engine.readiness({ look: 'ink', subject: 'scene' })).toEqual({
      ready: false,
      downloads: [],
    });
  });

  it('each entry is the ref store.download takes', async () => {
    const { store, engine } = setup({ backend: 'webgpu', shaderF16: false });
    await photo(engine);
    absent(store, 'dinov2-small/1');
    const { downloads } = await engine.readiness({ look: 'dino' });
    expect(downloads).toEqual([
      { model: 'dinov2-small', variant: 1, label: 'DINOv2-small', bytes: 88.5e6, optional: true },
    ]);
    for (const d of downloads) await store.download(d);
    expect(await engine.readiness({ look: 'dino' })).toEqual({ ready: false, downloads: [] });
  });

  it('sizes follow the device: WebGPU with and without shader-f16, then WASM after a fallback', async () => {
    const sizes = async (engine: Engine, store: FakeStore) => {
      store.states = new Map(
        Object.values(ENTRIES).flatMap((e) =>
          e.variants.map((_, i) => [`${e.id}/${i}`, { kind: 'absent' as const }]),
        ),
      );
      const r = await engine.readiness({ look: 'dino', subject: 'object' });
      return Object.fromEntries(r.downloads.map((d) => [d.model, d.bytes / 1e6]));
    };

    const f16 = setup({ backend: 'webgpu', shaderF16: true });
    expect(await sizes(f16.engine, f16.store)).toEqual({
      'da-v2-small': 99.1,
      'birefnet-lite': 114.8,
      'dinov2-small': 44.4,
    });

    // no shader-f16: fp32 DINOv2, and BiRefNet's WASM export (it has no fp32 WebGPU one)
    const noF16 = setup({ backend: 'webgpu', shaderF16: false });
    expect(await sizes(noF16.engine, noF16.store)).toEqual({
      'da-v2-small': 99.1,
      'birefnet-lite': 98.5,
      'dinov2-small': 88.5,
    });

    // the main worker fell back to WASM on the first photo (depth reported it); the object worker did not
    const fellBack = setup({ backend: 'webgpu', shaderF16: true });
    fellBack.signals.backend = 'wasm';
    await photo(fellBack.engine, 'scene');
    expect(await sizes(fellBack.engine, fellBack.store)).toEqual({
      'birefnet-lite': 114.8,
      'dinov2-small': 44.4,
    });

    const wasm = setup({ backend: 'wasm', shaderF16: false });
    expect(await sizes(wasm.engine, wasm.store)).toEqual({
      'da-v2-small': 49.6,
      'birefnet-lite': 98.5,
      'dinov2-small': 44.4,
    });
  });
});

describe('readiness with the real catalogue', () => {
  it('names the model of each task still needed', async () => {
    const store = new FakeStore();
    store.state = async () => ({ kind: 'absent' });
    const engine = createEngine(
      {} as HTMLCanvasElement,
      { signals: new FakeSignals(), store, createRenderer: () => new FakeRenderer() },
      { device: async () => ({ backend: 'wasm', shaderF16: false }) },
    );
    const r = await engine.readiness({ look: 'dino', subject: 'object' });
    expect(r.downloads.map((d) => [d.model, d.optional])).toEqual([
      ['da-v2-small', false],
      ['birefnet-lite', true],
      ['dinov2-small', true],
    ]);
    expect(r.downloads.every((d) => d.bytes > 1e6)).toBe(true);
  });
});

describe('original', () => {
  it('is a copy of the crop', async () => {
    const { engine } = setup();
    expect(engine.original()).toBeUndefined();
    await photo(engine);
    const a = engine.original()!;
    expect(a).toEqual(CROP);
    a[0] = 99;
    expect(engine.original()![0]).toBe(7);
  });
});
