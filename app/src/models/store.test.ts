import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { StorageUnavailable, type ModelStore } from '@/core/models';
import { Cancelled, ModelLoadFailed, ModelNotInstalled } from '@/core/signals-api';
import { fileUrl, type ModelEntry, type ModelFile } from './catalogue';
import { CACHE, LEGACY_CACHE, SEEN_KEY, createBrowserStore } from './store';

// A catalogue of small files: `small` (web-default) has two variants sharing one file plus a second file, `big`
// (web-optional) one file.
const bytesA = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
const bytesB = new Uint8Array([11, 12, 13]);
const bytesC = new Uint8Array([21, 22, 23, 24, 25, 26]);
const file = (path: string, bytes: Uint8Array): ModelFile => ({
  repo: 'test/repo',
  revision: 'abc',
  path,
  bytes: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex'),
});
const A = file('a.onnx', bytesA);
const B = file('b.onnx', bytesB);
const C = file('c.onnx', bytesC);
const BODY = new Map([
  [fileUrl(A), bytesA],
  [fileUrl(B), bytesB],
  [fileUrl(C), bytesC],
]);
const entry = (id: string, tier: ModelEntry['tier'], files: ModelFile[]): ModelEntry => ({
  id,
  task: 'depth',
  label: id,
  summary: '',
  tier,
  licence: { spdx: 'MIT', url: '', attribution: '' },
  upstream: '',
  variants: files.map((f) => ({ backend: 'wasm', dtype: 'fp32', file: f })),
  speed: [],
});
const CATALOGUE = [entry('small', 'web-default', [A, A, B]), entry('big', 'web-optional', [C])];
const smallA = { model: 'small', variant: 0 };
const smallA2 = { model: 'small', variant: 1 }; // the same file as smallA
const smallB = { model: 'small', variant: 2 };
const bigC = { model: 'big', variant: 0 };

/** CacheStorage in memory; `put` can be made to fail. */
class FakeCache {
  entries = new Map<string, Uint8Array>();
  putError?: Error;
  async match(req: RequestInfo | URL) {
    const b = this.entries.get(String(req instanceof Request ? req.url : req));
    return b ? new Response(b.slice()) : undefined;
  }
  async put(req: RequestInfo | URL, res: Response) {
    if (this.putError) throw this.putError;
    this.entries.set(String(req), new Uint8Array(await res.arrayBuffer()));
  }
  async delete(req: RequestInfo | URL) {
    return this.entries.delete(String(req instanceof Request ? req.url : req));
  }
  async keys() {
    return [...this.entries.keys()].map((u) => new Request(u));
  }
}
class FakeCaches {
  named = new Map<string, FakeCache>();
  async open(name: string) {
    if (!this.named.has(name)) this.named.set(name, new FakeCache());
    return this.named.get(name)!;
  }
  async has(name: string) {
    return this.named.has(name);
  }
  async delete(name: string) {
    return this.named.delete(name);
  }
  get ours() {
    return this.named.get(CACHE)!;
  }
}

/** fetch whose response bodies the test feeds by hand (`feed`), or serves at once (`serveAll`). */
function manualFetch() {
  const requests: {
    url: string;
    push: (b: Uint8Array) => void;
    end: () => void;
    fail: (e: Error) => void;
  }[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    let ctrl!: ReadableStreamDefaultController<Uint8Array>;
    const body = new ReadableStream<Uint8Array>({ start: (c) => void (ctrl = c) });
    init?.signal?.addEventListener('abort', () => ctrl.error(new DOMException('aborted', 'AbortError')));
    requests.push({
      url: String(input),
      push: (b) => ctrl.enqueue(b),
      end: () => ctrl.close(),
      fail: (e) => ctrl.error(e),
    });
    return new Response(body);
  });
  return { fetch: fn as unknown as typeof fetch, calls: fn, requests };
}
const serveAll = (bodies = BODY) =>
  vi.fn(async (input: RequestInfo | URL) => new Response(bodies.get(String(input))!.slice()));

class MemoryStorage {
  items = new Map<string, string>();
  getItem = (k: string) => this.items.get(k) ?? null;
  setItem = (k: string, v: string) => void this.items.set(k, v);
}

function setup(opts: { fetch?: typeof fetch; storage?: MemoryStorage; caches?: FakeCaches } = {}) {
  const caches = opts.caches ?? new FakeCaches();
  const storage = opts.storage ?? new MemoryStorage();
  const persist = vi.fn(async () => false);
  const store: ModelStore = createBrowserStore({
    caches: caches as unknown as CacheStorage,
    fetch: opts.fetch ?? (serveAll() as unknown as typeof fetch),
    storage,
    persist,
    catalogue: CATALOGUE,
  });
  return { store, caches, storage, persist };
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('browser model store', () => {
  it('downloads with progress, verifies, stores, and reads back', async () => {
    const net = manualFetch();
    const { store, caches } = setup({ fetch: net.fetch });
    const progress: number[] = [];
    const done = store.download(smallA, (p) => progress.push(p.loaded), undefined);
    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    net.requests[0].push(bytesA.slice(0, 4));
    await vi.waitFor(() =>
      expect(store.state(smallA)).resolves.toEqual({ kind: 'downloading', loaded: 4, total: 10 }),
    );
    net.requests[0].push(bytesA.slice(4));
    net.requests[0].end();
    await done;
    expect(progress).toEqual([0, 4, 10]);
    expect(await store.state(smallA)).toEqual({ kind: 'ready' });
    expect(await store.state(smallA2)).toEqual({ kind: 'ready' }); // same file
    expect(await store.state(smallB)).toEqual({ kind: 'absent' });
    expect(await store.read(smallA)).toEqual(bytesA);
    expect([...caches.ours.entries.keys()]).toEqual([fileUrl(A)]);
  });

  it('does not fetch a file that is already stored', async () => {
    const fetch = serveAll();
    const { store } = setup({ fetch: fetch as unknown as typeof globalThis.fetch });
    await store.download(smallA, () => {});
    await store.download(smallA2, () => {});
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a size mismatch', new Uint8Array([1, 2, 3])],
    ['a longer body', new Uint8Array(11)],
    ['a hash mismatch', new Uint8Array(10)],
  ])('fails as integrity on %s and stores nothing', async (_, body) => {
    const fetch = serveAll(new Map([[fileUrl(A), body]]));
    const { store, caches } = setup({ fetch: fetch as unknown as typeof globalThis.fetch });
    await expect(store.download(smallA, () => {})).rejects.toBeInstanceOf(ModelLoadFailed);
    expect(await store.state(smallA)).toEqual({ kind: 'failed', reason: 'integrity' });
    expect(caches.ours.entries.size).toBe(0);
    await expect(store.read(smallA)).rejects.toBeInstanceOf(ModelNotInstalled);
  });

  it('fails as network on a fetch error, an HTTP error or a broken stream; a retry works', async () => {
    const net = manualFetch();
    const flaky = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('offline'))
      .mockResolvedValueOnce(new Response('nope', { status: 503 }))
      .mockImplementation(net.fetch);
    const { store } = setup({ fetch: flaky });
    for (let i = 0; i < 2; i++) {
      await expect(store.download(smallA, () => {})).rejects.toBeInstanceOf(ModelLoadFailed);
      expect(await store.state(smallA)).toEqual({ kind: 'failed', reason: 'network' });
    }
    const broken = store.download(smallA, () => {});
    expect(await store.state(smallA)).toMatchObject({ kind: 'downloading' }); // not the old error
    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    net.requests[0].fail(new TypeError('connection reset'));
    await expect(broken).rejects.toBeInstanceOf(ModelLoadFailed);
    expect(await store.state(smallA)).toEqual({ kind: 'failed', reason: 'network' });

    const retry = store.download(smallA, () => {});
    await vi.waitFor(() => expect(net.requests).toHaveLength(2));
    net.requests[1].push(bytesA);
    net.requests[1].end();
    await retry;
    expect(await store.state(smallA)).toEqual({ kind: 'ready' });
  });

  it('maps QuotaExceededError on write to quota', async () => {
    const { store, caches } = setup();
    (await caches.open(CACHE)).putError = new DOMException('full', 'QuotaExceededError');
    await expect(store.download(smallA, () => {})).rejects.toBeInstanceOf(ModelLoadFailed);
    expect(await store.state(smallA)).toEqual({ kind: 'failed', reason: 'quota' });
  });

  it('shares one download between callers, including two variants naming the same file', async () => {
    const net = manualFetch();
    const { store } = setup({ fetch: net.fetch });
    const p1: number[] = [];
    const p2: number[] = [];
    const d1 = store.download(smallA, (p) => p1.push(p.loaded));
    const d2 = store.download(smallA2, (p) => p2.push(p.loaded));
    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    net.requests[0].push(bytesA);
    net.requests[0].end();
    await Promise.all([d1, d2]);
    expect(net.calls).toHaveBeenCalledTimes(1);
    expect(p1).toEqual([0, 10]);
    expect(p2).toEqual([0, 10]);
  });

  it("a caller's abort detaches only that caller; the download goes on and is stored", async () => {
    const net = manualFetch();
    const { store } = setup({ fetch: net.fetch });
    const leaving = new AbortController();
    const p1: number[] = [];
    const d1 = store.download(smallA, (p) => p1.push(p.loaded), leaving.signal);
    const d2 = store.download(smallA, () => {});
    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    net.requests[0].push(bytesA.slice(0, 5));
    await vi.waitFor(() => expect(p1).toEqual([0, 5]));
    leaving.abort();
    await expect(d1).rejects.toBeInstanceOf(Cancelled);
    net.requests[0].push(bytesA.slice(5));
    net.requests[0].end();
    await d2;
    expect(p1).toEqual([0, 5]); // no progress after detaching
    expect(await store.state(smallA)).toEqual({ kind: 'ready' });

    // alone: the only caller leaves, the download still completes
    const alone = new AbortController();
    const d3 = store.download(smallB, () => {}, alone.signal);
    await vi.waitFor(() => expect(net.requests).toHaveLength(2));
    alone.abort();
    await expect(d3).rejects.toBeInstanceOf(Cancelled);
    net.requests[1].push(bytesB);
    net.requests[1].end();
    await vi.waitFor(() => expect(store.state(smallB)).resolves.toEqual({ kind: 'ready' }));
  });

  it('cancel stops the shared download for every caller and stores nothing', async () => {
    const net = manualFetch();
    const { store, caches } = setup({ fetch: net.fetch });
    const d1 = store.download(smallA, () => {});
    const d2 = store.download(smallA2, () => {});
    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    net.requests[0].push(bytesA.slice(0, 5));
    store.cancel(smallA2);
    await expect(d1).rejects.toBeInstanceOf(Cancelled);
    await expect(d2).rejects.toBeInstanceOf(Cancelled);
    expect(await store.state(smallA)).toEqual({ kind: 'absent' });
    expect(caches.ours.entries.size).toBe(0);
  });

  it('stores nothing when cancelled after the last byte, while the file is being hashed', async () => {
    const { store, caches } = setup();
    const d = store.download(smallA, (p) => {
      if (p.loaded === p.total) store.cancel(smallA);
    });
    await expect(d).rejects.toBeInstanceOf(Cancelled);
    expect(caches.ours.entries.size).toBe(0);
    expect(await store.state(smallA)).toEqual({ kind: 'absent' });
  });

  it('a download right after cancel starts afresh instead of joining the cancelled one', async () => {
    const net = manualFetch();
    const { store } = setup({ fetch: net.fetch });
    const old = store.download(smallA, () => {});
    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    store.cancel(smallA);
    const fresh = store.download(smallA, () => {});
    await expect(old).rejects.toBeInstanceOf(Cancelled);
    await vi.waitFor(() => expect(net.requests).toHaveLength(2));
    expect(await store.state(smallA)).toMatchObject({ kind: 'downloading' }); // the old job did not clear it
    net.requests[1].push(bytesA);
    net.requests[1].end();
    await fresh;
    expect(await store.state(smallA)).toEqual({ kind: 'ready' });
  });

  it('a throwing listener does not fail the shared download', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { store } = setup();
    store.onChange(() => {
      throw new Error('ui bug');
    });
    await store.download(smallA, () => {
      throw new Error('ui bug');
    });
    expect(await store.state(smallA)).toEqual({ kind: 'ready' });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it('tries the start-up again after it failed', async () => {
    const caches = new FakeCaches();
    const open = vi.spyOn(caches, 'open').mockRejectedValueOnce(new Error('SecurityError'));
    const { store } = setup({ caches });
    await expect(store.state(smallA)).rejects.toThrow('SecurityError');
    expect(await store.state(smallA)).toEqual({ kind: 'absent' });
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('reports evicted for a model seen ready whose file is gone, until dismissed or downloaded', async () => {
    const storage = new MemoryStorage();
    const first = setup({ storage });
    await first.store.download(bigC, () => {});
    await first.store.download(smallA, () => {});
    expect(JSON.parse(storage.getItem(SEEN_KEY)!)).toEqual(['big', 'small']);

    // next session: the browser cleared the cache
    const second = setup({ storage });
    expect(await second.store.state(bigC)).toEqual({ kind: 'evicted' });
    expect(await second.store.state(smallB)).toEqual({ kind: 'evicted' }); // every absent variant of the model
    const changed: string[] = [];
    second.store.onChange((m) => changed.push(m));
    second.store.dismiss('big');
    second.store.dismiss('big'); // no-op
    expect(changed).toEqual(['big']);
    expect(await second.store.state(bigC)).toEqual({ kind: 'absent' });
    await second.store.download(smallA, () => {});
    expect(await second.store.state(smallB)).toEqual({ kind: 'absent' }); // the model is back
    expect(JSON.parse(storage.getItem(SEEN_KEY)!)).toEqual(['small']);

    // a third session still finds nothing evicted
    const third = setup({ storage, caches: second.caches });
    expect(await third.store.state(bigC)).toEqual({ kind: 'absent' });
    expect(await third.store.state(smallA)).toEqual({ kind: 'ready' });
  });

  it('sweeps cache entries the catalogue does not name', async () => {
    const caches = new FakeCaches();
    const ours = await caches.open(CACHE);
    const old = 'https://huggingface.co/test/repo/resolve/old/a.onnx';
    ours.entries.set(old, bytesA);
    ours.entries.set(fileUrl(A), bytesA);
    const { store } = setup({ caches });
    expect(await store.state(smallA)).toEqual({ kind: 'ready' });
    expect([...ours.entries.keys()]).toEqual([fileUrl(A)]);
  });

  it('migrates checked entries from transformers-cache once, skips a corrupt one, then drops that cache', async () => {
    const caches = new FakeCaches();
    const legacy = await caches.open(LEGACY_CACHE);
    legacy.entries.set(fileUrl(A), bytesA);
    legacy.entries.set(fileUrl(C), new Uint8Array(bytesC.length)); // right size, wrong bytes
    legacy.entries.set('https://huggingface.co/test/repo/resolve/abc/config.json', new Uint8Array([123]));
    const fetch = serveAll();
    const { store, storage } = setup({ caches, fetch: fetch as unknown as typeof globalThis.fetch });
    expect(await store.state(smallA)).toEqual({ kind: 'ready' });
    expect(await store.state(bigC)).toEqual({ kind: 'absent' });
    expect(await caches.has(LEGACY_CACHE)).toBe(false);
    expect([...caches.ours.entries.keys()]).toEqual([fileUrl(A)]);
    expect(JSON.parse(storage.getItem(SEEN_KEY)!)).toEqual(['small']);
    expect(fetch).not.toHaveBeenCalled();
    await store.download(bigC, () => {}); // the corrupt one downloads normally
    expect(await store.read(bigC)).toEqual(bytesC);
  });

  it('usedBytes sums the catalogue sizes of the files present, a shared file once', async () => {
    const { store } = setup();
    expect(await store.usedBytes()).toBe(0);
    await store.download(smallA, () => {});
    await store.download(smallA2, () => {});
    await store.download(bigC, () => {});
    expect(await store.usedBytes()).toBe(bytesA.length + bytesC.length);
  });

  it('remove deletes every variant file of the model, including one being downloaded', async () => {
    const net = manualFetch();
    const { store, caches } = setup({ fetch: net.fetch });
    const dA = store.download(smallA, () => {});
    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    net.requests[0].push(bytesA);
    net.requests[0].end();
    await dA;
    const dB = store.download(smallB, () => {});
    await vi.waitFor(() => expect(net.requests).toHaveLength(2));
    await store.remove('small');
    await expect(dB).rejects.toBeInstanceOf(Cancelled);
    expect(caches.ours.entries.size).toBe(0);
    for (const ref of [smallA, smallA2, smallB]) expect(await store.state(ref)).toEqual({ kind: 'absent' });
  });

  it('onChange follows a download it did not start; unsubscribe stops it', async () => {
    const net = manualFetch();
    const { store } = setup({ fetch: net.fetch });
    const changed: string[] = [];
    const off = store.onChange((m) => changed.push(m));
    const d = store.download(bigC, () => {});
    expect(changed).toEqual(['big']); // started, before any await
    expect(await store.state(bigC)).toEqual({ kind: 'downloading', loaded: 0, total: bytesC.length });
    await vi.waitFor(() => expect(net.requests).toHaveLength(1));
    net.requests[0].push(bytesC.slice(0, 3));
    await vi.waitFor(() => expect(changed).toHaveLength(2)); // progress
    net.requests[0].push(bytesC.slice(3));
    net.requests[0].end();
    await d;
    await settle();
    expect(changed).toEqual(['big', 'big', 'big', 'big']); // start, two chunks, done
    off();
    await store.remove('big');
    expect(changed).toHaveLength(4);
  });

  it('asks for persistent storage on the first web-optional download only', async () => {
    const { store, persist } = setup();
    await store.download(smallA, () => {});
    expect(persist).not.toHaveBeenCalled();
    await store.download(bigC, () => {});
    await store.remove('big');
    await store.download(bigC, () => {});
    expect(persist).toHaveBeenCalledTimes(1);
  });

  it('without a Cache API every call rejects with StorageUnavailable, not a TypeError', async () => {
    const store = createBrowserStore({
      caches: undefined as unknown as CacheStorage,
      fetch: serveAll() as unknown as typeof fetch,
      persist: async () => false,
      catalogue: CATALOGUE,
    });
    await expect(store.state(smallA)).rejects.toBeInstanceOf(StorageUnavailable);
    await expect(store.read(smallA)).rejects.toBeInstanceOf(StorageUnavailable);
    await expect(store.download(smallA, () => {})).rejects.toBeInstanceOf(ModelLoadFailed);
  });

  it('read never downloads: it rejects with ModelNotInstalled and the size', async () => {
    const fetch = serveAll();
    const { store } = setup({ fetch: fetch as unknown as typeof globalThis.fetch });
    const err = await store.read(bigC).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelNotInstalled);
    expect(err).toMatchObject({ model: 'big', bytes: bytesC.length });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('rejects an unknown model or variant', async () => {
    const { store } = setup();
    await expect(store.state({ model: 'nope', variant: 0 })).rejects.toThrow('unknown model');
    await expect(store.download({ model: 'small', variant: 9 }, () => {})).rejects.toThrow('unknown model');
  });
});
