// The engine (docs/spec/engine.md §5): one photo's state and the subject mode, between a UI and the two workers.
//
// State
//   photo    the current photo: its crop and one TaskRun per model task, shared by every caller and kept once it
//            resolved. A new photo is a new object, so a run still going for an older photo lands in an object
//            nobody reads any more: that is the whole staleness rule for model outputs.
//   subject  the mode last asked for.
//   base     what the renderer holds: the base fields of one photo in one mode, which the field groups belong to.
//            Written only by renderer steps, which run one at a time, so it is always true. Each setSignals makes
//            a new object, so isCurrent(base) is the generation check before touching the renderer.
//   era      aborted whenever another photo or mode is asked for, so older prepares stop waiting at once.
//
// Async rules (§3.3, §5)
//   - An AbortSignal only detaches its caller, who gets Cancelled at once. The engine keeps going towards the photo
//     and mode last asked for: model runs, their downloads and the base fields finish whoever waits. A detached
//     prepare skips its remaining field groups (hasFields stays truthful: the next prepare adds them).
//   - A newer photo or mode stops nothing: work for an older one is dropped at its next renderer step (Cancelled).
//   - A failed model run or base is forgotten, so the next call tries again (after a download, say).
//   - Renderer steps run one at a time, in the order they are queued (gpu); prepare() calls one after another.
import type { CreateEngine, Engine, EngineDeps, EngineProgress, Readiness, SubjectMode } from '@/core/engine';
import type { LookId, LookInfo } from '@/core/effects';
import type {
  Blend,
  EngineRenderer,
  FieldGroup,
  FieldInputs,
  FieldView,
  Layer,
  Params,
} from '@/core/renderer';
import { REF_SIZE, type CropBox } from '@/core/signals';
import { Cancelled, type Task, type TaskOutputs } from '@/core/signals-api';
import { LOOKS } from '@/effects/meta';
import { CATALOGUE, detectDevice, type Backend, type Catalogue, type Device } from './models';

const N = REF_SIZE;

/** The model output each field group is derived from (undefined: from the base fields alone). */
const FIELD_TASK: Record<FieldGroup, Task | undefined> = {
  relief: undefined,
  tone: undefined,
  fourier: undefined,
  edges: 'edges',
  dino: 'features',
};

/** The model that makes each mode's mask; scene has none (mask = 1 everywhere). */
const MASK_TASK = {
  person: 'mask-person',
  object: 'mask-object',
  scene: undefined,
} as const satisfies Record<SubjectMode, Task | undefined>;

type Emit = (p: EngineProgress) => void;

/** One model run that several callers wait on, each with its own progress callback. */
class TaskRun<T> {
  done = false;
  private readonly listeners = new Set<Emit>();
  readonly result: Promise<T>;

  constructor(start: (emit: Emit) => Promise<T>) {
    this.result = start((p) => this.listeners.forEach((l) => l(p)));
    this.result.then(
      () => {
        this.done = true;
        this.listeners.clear();
      },
      () => this.listeners.clear(),
    );
  }

  join(emit: Emit): Promise<T> {
    if (!this.done) this.listeners.add(emit);
    return this.result;
  }
}

interface Photo {
  crop: Promise<Uint8ClampedArray>;
  image?: Uint8ClampedArray; // the crop once it arrived, for original()
  runs: Map<Task, TaskRun<TaskOutputs[Task]>>;
}

interface Base {
  photo: Photo;
  subject: SubjectMode;
  subjectFound: boolean;
}

export interface EngineOptions {
  /** Tests pass their own, so their sizes do not follow the catalogue's pinned files. */
  catalogue?: Catalogue;
  /** Default: what the browser offers. A page that forces a backend on the signals facade passes the same here. */
  device?: () => Promise<Device>;
}

/** A waiter's view of shared work: rejects with Cancelled as soon as any signal aborts; the work goes on. */
function detach<T>(work: Promise<T>, ...signals: (AbortSignal | undefined)[]): Promise<T> {
  const live = signals.filter((s) => s !== undefined);
  if (live.length === 0) return work;
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(new Cancelled());
    if (live.some((s) => s.aborted)) {
      work.catch(() => {}); // nobody waits for it: its failure must not surface as unhandled
      return abort();
    }
    live.forEach((s) => s.addEventListener('abort', abort, { once: true }));
    void work.then(resolve, reject).finally(() => live.forEach((s) => s.removeEventListener('abort', abort)));
  });
}

/** The caller's progress callback, silent once the caller has left. */
const forCaller =
  (onProgress: Emit, signal?: AbortSignal): Emit =>
  (p) => {
    if (!signal?.aborted) onProgress(p);
  };

function lookInfo(id: LookId): LookInfo {
  const info = LOOKS.find((l) => l.id === id);
  if (!info) throw new Error(`unknown look: ${id}`);
  return info;
}

class EngineImpl implements Engine {
  subject: SubjectMode = 'person';
  private readonly renderer: EngineRenderer;
  private photo: Photo | undefined;
  private base: Base | undefined;
  private basing: Promise<Base> | undefined; // the base for the photo and mode last asked for, until it fails
  private era = new AbortController();
  private gpuQueue: Promise<unknown> = Promise.resolve();
  private prepares: Promise<unknown> = Promise.resolve();
  private backend: Backend | undefined; // what the main worker last ran on: differs from detection after a fallback
  private device: Promise<Device> | undefined;
  private disposed = false;
  private readonly catalogue: Catalogue;

  constructor(
    canvas: HTMLCanvasElement,
    private readonly deps: EngineDeps,
    private readonly opts: EngineOptions,
  ) {
    this.renderer = deps.createRenderer(canvas);
    this.catalogue = opts.catalogue ?? CATALOGUE;
  }

  async setPhoto(
    bitmap: ImageBitmap,
    crop: CropBox,
    subject: SubjectMode,
    onProgress: Emit,
    signal?: AbortSignal,
  ): Promise<{ subjectFound: boolean }> {
    this.alive();
    if (signal?.aborted) throw new Cancelled();
    const photo: Photo = {
      crop: this.deps.signals.crop(bitmap, crop).then((image) => (photo.image = image)),
      runs: new Map(),
    };
    this.photo = photo;
    this.subject = subject;
    this.newEra();
    const base = await detach(this.startBase(photo, subject, forCaller(onProgress, signal)), signal);
    return { subjectFound: base.subjectFound };
  }

  async setSubject(
    subject: SubjectMode,
    onProgress: Emit,
    signal?: AbortSignal,
  ): Promise<{ subjectFound: boolean }> {
    this.alive();
    if (signal?.aborted) throw new Cancelled();
    if (!this.photo) throw new Error('setSubject: no photo yet');
    if (subject !== this.subject) this.newEra();
    this.subject = subject;
    const base = await detach(this.startBase(this.photo, subject, forCaller(onProgress, signal)), signal);
    return { subjectFound: base.subjectFound };
  }

  /** Crop, depth and the mode's mask (cached or run), then the base fields, unless the renderer has them. */
  private startBase(photo: Photo, subject: SubjectMode, emit: Emit): Promise<Base> {
    const t0 = performance.now();
    const work = (async () => {
      const [image, depth, mask] = await Promise.all([
        photo.crop,
        this.output(photo, 'depth', emit),
        this.mask(photo, subject, emit),
      ]);
      return this.gpu(async () => {
        if (photo !== this.photo || subject !== this.subject) throw new Cancelled(); // another was asked for
        // Already drawn: the same request twice, or a switch back after a failed one.
        if (this.base?.photo === photo && this.base.subject === subject) return this.base;
        const maskTask = MASK_TASK[subject];
        this.base = undefined; // setSignals drops the old base fields and every group
        emit({ stage: 'fields', group: 'base', done: false });
        const meta = {
          depthModel: this.catalogue.modelFor('depth').id,
          maskModel: maskTask ? this.catalogue.modelFor(maskTask).id : 'none',
          backend: this.backend ?? 'wasm',
          ms: performance.now() - t0,
        };
        const { subjectFound } = await this.renderer.setSignals({ size: N, image, depth, mask, meta });
        emit({ stage: 'fields', group: 'base', done: true });
        return (this.base = { photo, subject, subjectFound });
      });
    })();
    this.basing = work;
    work.catch(() => {
      if (this.basing === work) this.basing = undefined;
    });
    return work;
  }

  async prepare(look: LookId, onProgress: Emit, signal?: AbortSignal): Promise<void> {
    this.alive();
    const info = lookInfo(look);
    if (signal?.aborted) throw new Cancelled();
    const emit = forCaller(onProgress, signal);
    const era = this.era.signal;
    const work = this.prepares.then(() => this.addGroups(info, emit, signal, era));
    this.prepares = work.catch(() => {});
    return detach(work, signal);
  }

  /** The base (waited for, or tried again), then for each group the renderer lacks: its input, then addFields. */
  private async addGroups(info: LookInfo, emit: Emit, signal: AbortSignal | undefined, era: AbortSignal) {
    // Stop waiting once nobody wants the result, so the next prepare does not wait for it either.
    const wait = <T>(p: Promise<T>) => detach(p, signal, era);
    const stale = (base: Base) => !this.isCurrent(base) || !!signal?.aborted || era.aborted;
    if (!this.photo) throw new Error('prepare: no photo yet');
    const base = await wait(this.basing ?? this.startBase(this.photo, this.subject, emit));
    for (const group of info.fields) {
      if (stale(base)) throw new Cancelled();
      if (this.renderer.hasFields(group)) continue;
      const input = await wait(this.input(base.photo, group, emit));
      await this.gpu(async () => {
        if (stale(base)) throw new Cancelled();
        emit({ stage: 'fields', group, done: false });
        await this.renderer.addFields(group, input);
        emit({ stage: 'fields', group, done: true });
      });
    }
    if (stale(base)) throw new Cancelled();
  }

  async readiness({
    look,
    subject = this.subject,
  }: {
    look?: LookId;
    subject?: SubjectMode;
  }): Promise<Readiness> {
    const groups = look === undefined ? [] : lookInfo(look).fields;
    const base = this.base;
    const ready =
      !!base &&
      base.photo === this.photo &&
      base.subject === subject &&
      groups.every((g) => this.renderer.hasFields(g));

    // Model outputs render() would still need: with no photo yet, depth and the mask too.
    const tasks = new Set<Task>();
    for (const task of ['depth', MASK_TASK[subject], ...groups.map((g) => FIELD_TASK[g])] as const)
      if (task && !this.photo?.runs.get(task)?.done) tasks.add(task);
    if (tasks.size === 0) return { ready, downloads: [] };

    const device = await (this.device ??= (this.opts.device ?? detectDevice)());
    const downloads: Readiness['downloads'] = [];
    for (const task of tasks) {
      const entry = this.catalogue.modelFor(task);
      // The object worker picks its own backend (§3.3): the main worker's fallback does not move it.
      const backend = task === 'mask-object' ? device.backend : (this.backend ?? device.backend);
      // No WebGPU variant (birefnet-lite without shader-f16): the object worker runs the WASM one.
      const variant =
        this.catalogue.pickVariant(entry, backend, device.shaderF16) ??
        this.catalogue.pickVariant(entry, 'wasm', device.shaderF16);
      if (variant === undefined) throw new Error(`readiness: ${entry.id} has no variant for this device`);
      const state = await this.deps.store.state({ model: entry.id, variant });
      if (state.kind !== 'ready')
        downloads.push({
          model: entry.id,
          variant,
          label: entry.label,
          bytes: entry.variants[variant].file.bytes,
          optional: entry.tier === 'web-optional',
        });
    }
    return { ready, downloads };
  }

  render(look: LookId, params: Params): void {
    this.renderer.render(look, params); // throws FieldsMissing until prepare(look) resolved
  }

  render2(a: Layer, b: Layer, blend: Blend): void {
    this.renderer.render2(a, b, blend); // throws FieldsMissing until prepare(a.look) and prepare(b.look) resolved
  }

  renderField(view: FieldView): boolean {
    return this.renderer.drawField(view);
  }

  fieldViews(): FieldView[] {
    return this.renderer.fieldViews();
  }

  toBitmap(size: number, layer?: 'a' | 'b'): Promise<ImageBitmap> {
    return this.renderer.toBitmap(size, layer);
  }

  exportPNG(size: number): Promise<Blob> {
    return this.renderer.exportPNG(size);
  }

  original(): Uint8ClampedArray | undefined {
    return this.photo?.image?.slice();
  }

  dispose(): void {
    this.disposed = true;
    this.photo = undefined; // work in flight finds itself stale
    this.newEra();
    this.renderer.dispose();
  }

  private alive() {
    if (this.disposed) throw new Error('engine disposed');
  }

  private newEra() {
    this.era.abort();
    this.era = new AbortController();
  }

  /** The renderer holds this base, and it is the photo and mode last asked for. */
  private isCurrent(base: Base): boolean {
    return base === this.base && base.photo === this.photo && base.subject === this.subject;
  }

  /** A model output for this photo: cached, joined while it runs, or started. A failed run is forgotten. */
  private output<T extends Task>(photo: Photo, task: T, emit: Emit): Promise<TaskOutputs[T]> {
    let run = photo.runs.get(task) as TaskRun<TaskOutputs[T]> | undefined;
    if (!run) {
      // No AbortSignal on purpose: a run (and its download) always finishes (§3.3).
      run = new TaskRun(async (fan) =>
        this.deps.signals.run(task, await photo.crop, (p) => {
          if (p.stage === 'backend' && task !== 'mask-object') this.backend = p.backend; // the main worker's
          fan(p);
        }),
      );
      run.result.catch(() => photo.runs.delete(task));
      photo.runs.set(task, run);
    }
    return run.join(emit);
  }

  private mask(photo: Photo, subject: SubjectMode, emit: Emit): Promise<Float32Array> {
    const task = MASK_TASK[subject];
    return task ? this.output(photo, task, emit) : Promise.resolve(new Float32Array(N * N).fill(1));
  }

  private async input<G extends FieldGroup>(photo: Photo, group: G, emit: Emit): Promise<FieldInputs[G]> {
    const task = FIELD_TASK[group];
    const out = task === undefined ? undefined : await this.output(photo, task, emit);
    return out as FieldInputs[G]; // FIELD_TASK pairs each group with the output FieldInputs names
  }

  /** Renderer steps, one at a time, so `base` always says what the renderer holds. */
  private gpu<T>(step: () => Promise<T>): Promise<T> {
    const run = this.gpuQueue.then(() => {
      if (this.disposed) throw new Cancelled();
      return step();
    });
    this.gpuQueue = run.catch(() => {});
    return run;
  }
}

export const createEngine = (canvas: HTMLCanvasElement, deps: EngineDeps, opts: EngineOptions = {}): Engine =>
  new EngineImpl(canvas, deps, opts);

createEngine satisfies CreateEngine;
