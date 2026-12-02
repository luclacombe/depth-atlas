// The facade's worker management (engine.md §3.3, §3.6) with fake workers and a fake store: which sessions each
// worker loads and releases, the WebGPU fallbacks, downloads and consent, cancellation.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelState, ModelStore, VariantRef } from '@/core/models';
import { REF_SIZE } from '@/core/signals';
import { Cancelled, ModelLoadFailed, ModelNotInstalled, type Progress, type Task } from '@/core/signals-api';
import { CATALOGUE } from '@/models/catalogue';
import { createSignalsApi, type SignalsOptions, type WorkerPort } from './index';
import type { FromWorker, ToWorker } from './protocol';

const image = new Uint8ClampedArray(REF_SIZE * REF_SIZE * 4);
const noop = () => {};

/** Every message each fake worker got, as `<role>:<backend> <type> <task>`. */
let log: string[];
/** Make a worker's reply an error: return the error name ('Crash': the worker dies), or undefined to succeed. */
let failWhen: (who: string, m: ToWorker) => 'ModelLoadFailed' | 'InferenceFailed' | 'Crash' | undefined;
/** Hold every run until released (cancellation tests). */
let hold: Promise<void> | undefined;

function fakePort(name: string): WorkerPort {
  let backend = '';
  const port: WorkerPort = {
    onmessage: null,
    onerror: null,
    terminate: () => log.push(`${name.replace('signals-', '')}:${backend} terminate`),
    postMessage(m: ToWorker) {
      if (m.type === 'init') {
        backend = m.backend;
        return;
      }
      const who = `${name.replace('signals-', '')}:${backend}`;
      log.push(`${who} ${m.type} ${m.task}`);
      const reply = async (): Promise<FromWorker | undefined> => {
        const err = failWhen(who, m);
        if (err === 'Crash') {
          port.onerror?.({ message: 'fake crash', preventDefault: noop } as ErrorEvent);
          return undefined;
        }
        if (err) return { type: 'error', id: m.id, name: err, message: 'fake failure' };
        if (m.type === 'load') return { type: 'loaded', id: m.id, ms: 1 };
        if (m.type === 'release') return { type: 'released', id: m.id };
        if (hold) await hold;
        const output =
          m.task === 'features'
            ? { grid: 37, dims: 384, data: new Float32Array(37 * 37 * 384) }
            : new Float32Array(REF_SIZE * REF_SIZE);
        return { type: 'result', id: m.id, output, timing: { preMs: 0, runMs: 0, postMs: 0 } };
      };
      void reply().then((data) => data && port.onmessage?.({ data } as MessageEvent<FromWorker>));
    },
  };
  return port;
}

/** A store holding the files in `ready` (by URL-free key model#variant); downloads always succeed. */
function fakeStore(ready: Set<string>): ModelStore & { downloads: string[] } {
  const key = (r: VariantRef) => `${r.model}#${r.variant}`;
  const bytes = (r: VariantRef) => CATALOGUE.find((m) => m.id === r.model)!.variants[r.variant].file.bytes;
  return {
    downloads: [],
    async state(r): Promise<ModelState> {
      return ready.has(key(r)) ? { kind: 'ready' } : { kind: 'absent' };
    },
    async download(r, onProgress) {
      this.downloads.push(key(r));
      onProgress({ loaded: bytes(r), total: bytes(r) });
      ready.add(key(r));
    },
    cancel: noop,
    async read(r) {
      if (!ready.has(key(r))) throw new ModelNotInstalled(r.model, bytes(r));
      return new Uint8Array(4);
    },
    remove: async () => {},
    dismiss: noop,
    usedBytes: async () => 0,
    onChange: () => noop,
  };
}

/** Every variant of every model, as if all were downloaded. */
const everything = () => new Set(CATALOGUE.flatMap((m) => m.variants.map((_, i) => `${m.id}#${i}`)));

function api(opts: SignalsOptions & { ready?: Set<string> } = {}) {
  const store = fakeStore(opts.ready ?? everything());
  return { store, signals: createSignalsApi({ backend: 'webgpu', store, spawn: fakePort, ...opts }) };
}

const run = (s: ReturnType<typeof api>['signals'], task: Task, onProgress: (p: Progress) => void = noop) =>
  s.run(task, image, onProgress);

beforeEach(() => {
  log = [];
  failWhen = () => undefined;
  hold = undefined;
  // an adapter with shader-f16, so BiRefNet's 1024 export is the WebGPU choice
  vi.stubGlobal('navigator', {
    gpu: { requestAdapter: async () => ({ features: new Set(['shader-f16']) }) },
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('session policy', () => {
  it('loads each session once, keeps depth and MODNet, and only the last of TEED and DINOv2', async () => {
    const { signals } = api();
    for (const t of ['depth', 'mask-person', 'depth', 'edges', 'features', 'edges'] as Task[])
      await run(signals, t);
    expect(log).toEqual([
      'main:webgpu load depth',
      'main:webgpu run depth',
      'main:webgpu load mask-person',
      'main:webgpu run mask-person',
      'main:webgpu run depth',
      'main:webgpu load edges',
      'main:webgpu run edges',
      'main:webgpu release edges',
      'main:webgpu load features',
      'main:webgpu run features',
      'main:webgpu release features',
      'main:webgpu load edges',
      'main:webgpu run edges',
    ]);
  });

  it('runs BiRefNet in its own worker; object mode releases MODNet, and the object worker ends after each mask', async () => {
    const { signals } = api();
    await run(signals, 'mask-person');
    await run(signals, 'mask-object');
    await run(signals, 'mask-person');
    expect(log).toEqual([
      'main:webgpu load mask-person',
      'main:webgpu run mask-person',
      'main:webgpu release mask-person',
      'object:webgpu load mask-object',
      'object:webgpu run mask-object',
      'object:webgpu terminate', // right after the mask
      'main:webgpu load mask-person',
      'main:webgpu run mask-person',
    ]);
  });

  it('compute() is crop + depth + person mask through the same sessions', async () => {
    const { signals } = api();
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        getContext = () => ({ drawImage: noop, getImageData: () => ({ data: image }) });
      },
    );
    const raw = await signals.compute({} as ImageBitmap, { x: 0, y: 0, size: 10 }, noop);
    expect(raw.meta).toMatchObject({
      depthModel: 'onnx-community/depth-anything-v2-small@4472b73:fp32',
      maskModel: 'Xenova/modnet@fa2fa54:fp16',
      backend: 'webgpu',
    });
    expect(log).toEqual([
      'main:webgpu load depth',
      'main:webgpu run depth',
      'main:webgpu load mask-person',
      'main:webgpu run mask-person',
    ]);
  });
});

describe('fallbacks', () => {
  it('a WebGPU failure in the main worker moves it to WASM and reloads only the sessions it needs', async () => {
    const { signals } = api();
    await run(signals, 'depth');
    await run(signals, 'mask-person');
    failWhen = (who, m) => (who === 'main:webgpu' && m.type === 'run' ? 'InferenceFailed' : undefined);
    const backends: string[] = [];
    await run(signals, 'depth', (p) => p.stage === 'backend' && backends.push(p.backend));
    expect(backends).toEqual(['webgpu', 'wasm']);
    expect(log.slice(4)).toEqual([
      'main:webgpu run depth',
      'main:webgpu terminate',
      'main:wasm load depth', // not MODNet: it loads when next needed
      'main:wasm run depth',
    ]);
    expect(await signals.backend()).toBe('wasm');
    expect(signals.fallbacks()).toEqual([expect.stringMatching(/^main: webgpu failed \(InferenceFailed\)/)]);
    expect(signals.timings().depth?.model).toBe('onnx-community/depth-anything-v2-small@4472b73:fp16');
  });

  it('a WASM failure is the caller error, typed, and the next run gets a fresh worker', async () => {
    const { signals } = api({ backend: 'wasm' });
    failWhen = (_, m) => (m.type === 'load' ? 'ModelLoadFailed' : undefined);
    await expect(run(signals, 'depth')).rejects.toMatchObject({ name: 'ModelLoadFailed' });
    failWhen = () => undefined;
    await run(signals, 'depth');
    expect(log).toEqual([
      'main:wasm load depth',
      'main:wasm terminate',
      'main:wasm load depth',
      'main:wasm run depth',
    ]);
  });

  it('a BiRefNet WebGPU failure moves only the object worker to WASM (the 512 export, which needs consent)', async () => {
    const ready = everything();
    ready.delete('birefnet-lite#1');
    const { signals, store } = api({ ready });
    await run(signals, 'depth');
    failWhen = (who, m) => (who === 'object:webgpu' && m.type === 'load' ? 'ModelLoadFailed' : undefined);
    const err = await run(signals, 'mask-object').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelNotInstalled);
    expect(err).toMatchObject({ model: 'birefnet-lite', bytes: 98484532 });
    expect(await signals.variant('mask-object')).toEqual({ model: 'birefnet-lite', variant: 1 });
    await store.download(await signals.variant('mask-object'), noop); // the user agreed
    await run(signals, 'mask-object');
    await run(signals, 'depth');
    expect(log).toEqual([
      'main:webgpu load depth',
      'main:webgpu run depth',
      'object:webgpu load mask-object',
      'object:webgpu terminate',
      'object:wasm terminate', // the refused run (consent needed) still ends the worker it had started
      'object:wasm load mask-object',
      'object:wasm run mask-object',
      'object:wasm terminate',
      'main:webgpu run depth',
    ]);
    expect(await signals.backend()).toBe('webgpu');
    expect(signals.fallbacks()).toEqual([expect.stringMatching(/^object: webgpu failed/)]);
  });

  it('&fail=object fails only the object worker on WebGPU', async () => {
    const inits: string[] = [];
    const spawn = (name: string) => {
      const port = fakePort(name);
      const post = port.postMessage.bind(port);
      port.postMessage = (m, t) => {
        if (m.type === 'init') inits.push(`${name} ${m.backend} ${m.fail ?? '-'}`);
        post(m, t);
      };
      return port;
    };
    const s = createSignalsApi({
      backend: 'webgpu',
      store: fakeStore(everything()),
      spawn,
      failWebGPU: 'object',
    });
    await run(s, 'depth');
    await run(s, 'mask-object');
    expect(inits).toEqual(['signals-main webgpu -', 'signals-object webgpu load']);
  });

  it('two callers on a failing WebGPU worker both recover on WASM, with one fallback recorded', async () => {
    const { signals } = api();
    failWhen = (who, m) => (who === 'main:webgpu' && m.type === 'run' ? 'InferenceFailed' : undefined);
    await Promise.all([run(signals, 'depth'), run(signals, 'edges')]);
    expect(log.filter((l) => l.startsWith('main:wasm run'))).toEqual([
      'main:wasm run depth',
      'main:wasm run edges',
    ]);
    expect(signals.fallbacks()).toHaveLength(1);
  });

  it('a crashed WebGPU worker falls back like a failed one', async () => {
    const { signals } = api();
    failWhen = (who, m) => (who === 'main:webgpu' && m.type === 'run' ? 'Crash' : undefined);
    await run(signals, 'depth');
    expect(log).toEqual([
      'main:webgpu load depth',
      'main:webgpu run depth',
      'main:webgpu terminate',
      'main:wasm load depth',
      'main:wasm run depth',
    ]);
    expect(signals.fallbacks()).toEqual([
      expect.stringMatching(/^main: webgpu failed \(Crashed\): fake crash/),
    ]);
  });

  it('a main worker fallback leaves the object worker on WebGPU', async () => {
    const { signals } = api();
    failWhen = (who, m) => (who === 'main:webgpu' && m.type === 'run' ? 'InferenceFailed' : undefined);
    await run(signals, 'depth');
    failWhen = () => undefined;
    await run(signals, 'mask-object');
    expect(log.slice(-3)).toEqual([
      'object:webgpu load mask-object',
      'object:webgpu run mask-object',
      'object:webgpu terminate',
    ]);
  });

  it('without shader-f16 the object worker starts in WASM', async () => {
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ features: new Set() }) } });
    const { signals } = api();
    await run(signals, 'mask-object');
    expect(log).toEqual([
      'object:wasm load mask-object',
      'object:wasm run mask-object',
      'object:wasm terminate',
    ]);
    expect(signals.fallbacks()).toEqual([]);
  });
});

describe('downloads and consent', () => {
  it('run() downloads a missing web-default model with progress, labelled from the catalogue', async () => {
    const ready = everything();
    ready.delete('teed#0');
    const { signals, store } = api({ ready });
    const events: Progress[] = [];
    await run(signals, 'edges', (p) => events.push(p));
    expect(store.downloads).toEqual(['teed#0']);
    expect(events).toEqual([
      { stage: 'backend', backend: 'webgpu' },
      { stage: 'download', model: 'TEED', loaded: 248429, total: 248429 },
      { stage: 'edges', done: false },
      { stage: 'edges', done: true },
    ]);
  });

  it('a missing web-optional model rejects with ModelNotInstalled and its size, and downloads nothing', async () => {
    const ready = everything();
    ready.delete('dinov2-small#0');
    const { signals, store } = api({ ready });
    await expect(run(signals, 'features')).rejects.toMatchObject({
      name: 'ModelNotInstalled',
      model: 'dinov2-small',
      bytes: 44420939,
    });
    expect(store.downloads).toEqual([]);
    expect(log).toEqual([]);
  });
});

describe('cancellation', () => {
  it('an abort detaches the caller at once; the run finishes and its session stays loaded', async () => {
    const { signals } = api();
    let release = noop;
    hold = new Promise((r) => (release = r));
    const ac = new AbortController();
    const p = signals.run('depth', image, noop, ac.signal);
    await vi.waitFor(() => expect(log).toContain('main:webgpu run depth'));
    ac.abort();
    await expect(p).rejects.toBeInstanceOf(Cancelled);
    release();
    hold = undefined;
    await run(signals, 'depth');
    expect(log).toEqual(['main:webgpu load depth', 'main:webgpu run depth', 'main:webgpu run depth']);
  });

  it('a queued job whose caller aborted is skipped', async () => {
    const { signals } = api();
    let release = noop;
    hold = new Promise((r) => (release = r));
    const first = run(signals, 'depth');
    const ac = new AbortController();
    const second = signals.run('edges', image, noop, ac.signal);
    await vi.waitFor(() => expect(log).toContain('main:webgpu run depth'));
    ac.abort();
    await expect(second).rejects.toBeInstanceOf(Cancelled);
    release();
    await first;
    await run(signals, 'depth');
    expect(log).toEqual(['main:webgpu load depth', 'main:webgpu run depth', 'main:webgpu run depth']);
  });

  it('a BiRefNet run in flight finishes before the object worker goes', async () => {
    const { signals } = api();
    let release = noop;
    hold = new Promise((r) => (release = r));
    const object = run(signals, 'mask-object');
    await vi.waitFor(() => expect(log).toContain('object:webgpu run mask-object'));
    expect(log).not.toContain('object:webgpu terminate');
    release();
    await expect(object).resolves.toBeInstanceOf(Float32Array);
    expect(log).toContain('object:webgpu terminate');
  });

  it('a second object run starts a fresh worker, and the main worker is untouched', async () => {
    const { signals } = api();
    await run(signals, 'depth');
    await run(signals, 'mask-object');
    await run(signals, 'mask-object');
    await run(signals, 'depth');
    expect(log).toEqual([
      'main:webgpu load depth',
      'main:webgpu run depth',
      'object:webgpu load mask-object',
      'object:webgpu run mask-object',
      'object:webgpu terminate',
      'object:webgpu load mask-object',
      'object:webgpu run mask-object',
      'object:webgpu terminate',
      'main:webgpu run depth',
    ]);
  });

  it('an aborted object run ends the object worker once its job is done', async () => {
    const { signals } = api();
    let release = noop;
    hold = new Promise((r) => (release = r));
    const ac = new AbortController();
    const object = signals.run('mask-object', image, noop, ac.signal);
    await vi.waitFor(() => expect(log).toContain('object:webgpu run mask-object'));
    ac.abort();
    await expect(object).rejects.toBeInstanceOf(Cancelled);
    expect(log).not.toContain('object:webgpu terminate');
    release();
    await vi.waitFor(() => expect(log).toContain('object:webgpu terminate'));
  });

  it('a failed object run ends the object worker too (WASM failure reaches the caller)', async () => {
    const { signals } = api({ backend: 'wasm' });
    failWhen = (who, m) => (who === 'object:wasm' && m.type === 'run' ? 'InferenceFailed' : undefined);
    await expect(run(signals, 'mask-object')).rejects.toBeInstanceOf(ModelLoadFailed);
    expect(log.filter((l) => l.includes('terminate'))).toEqual(['object:wasm terminate']);
    failWhen = () => undefined;
    await run(signals, 'mask-object');
    expect(log.at(-2)).toBe('object:wasm run mask-object');
  });

  it('after dispose() a run rejects with Cancelled', async () => {
    const { signals } = api();
    await run(signals, 'depth');
    signals.dispose();
    await expect(run(signals, 'depth')).rejects.toBeInstanceOf(Cancelled);
  });
});
