// The browser ModelStore (docs/spec/engine.md §7.2): model files in the Cache API, keyed by their Hugging Face URL.
// Whether a file is installed is never stored, always asked of the cache, so it cannot drift from what is really
// there; only `downloading` and `failed` live in memory, for this page.
import type { ModelState, ModelStore, VariantRef } from '../core/models';
import { Cancelled, ModelLoadFailed, ModelNotInstalled } from '../core/signals-api';
import { CATALOGUE, fileUrl, type ModelEntry, type ModelFile } from './catalogue';

export const CACHE = 'depth-atlas-models-v1';
/** Where transformers.js kept v0's models, under the same URLs. */
export const LEGACY_CACHE = 'transformers-cache';
/** localStorage: ids of the models seen ready, to tell an eviction from a model never downloaded. */
export const SEEN_KEY = 'depth-atlas-models-seen';

export interface StoreDeps {
  caches: CacheStorage;
  fetch: typeof fetch;
  /** Undefined where the browser blocks localStorage: evictions then show as `absent`. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  /** navigator.storage.persist(), asked on the first web-optional download. */
  persist: () => Promise<boolean>;
  /** Tests pass a catalogue of small files. */
  catalogue?: readonly ModelEntry[];
}

type Reason = Extract<ModelState, { kind: 'failed' }>['reason'];
type Progress = (p: { loaded: number; total: number }) => void;

class DownloadFailed extends Error {
  constructor(
    readonly reason: Reason,
    message: string,
  ) {
    super(message);
  }
}

/** One download per file URL, shared by every caller (two variants can name the same file: TEED). */
interface Job {
  abort: AbortController;
  listeners: Set<Progress>;
  done: Promise<void>;
}

const sha256 = async (bytes: Uint8Array<ArrayBuffer>) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');

/** Throws `integrity` unless the bytes are exactly the catalogue's file. */
async function verify(file: ModelFile, bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.length !== file.bytes)
    throw new DownloadFailed('integrity', `got ${bytes.length} bytes, the catalogue says ${file.bytes}`);
  if ((await sha256(bytes)) !== file.sha256) throw new DownloadFailed('integrity', 'sha256 mismatch');
}

/** Listeners belong to the UI: one that throws must not fail a download that every caller shares. */
function notify<T>(fns: Iterable<(x: T) => void>, x: T) {
  for (const fn of fns)
    try {
      fn(x);
    } catch (e) {
      console.error(e);
    }
}

/** The caller's promise: settles with `p`, or rejects with Cancelled when `signal` aborts first. */
function detach<T>(p: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return p;
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Cancelled());
    signal.addEventListener('abort', onAbort, { once: true });
    p.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
  });
}

export function createBrowserStore(deps: StoreDeps): ModelStore {
  const catalogue = deps.catalogue ?? CATALOGUE;
  const files = new Map<string, ModelFile>(); // every file the catalogue names, by URL
  for (const m of catalogue) for (const v of m.variants) files.set(fileUrl(v.file), v.file);
  const urlsOf = (m: ModelEntry) => [...new Set(m.variants.map((v) => fileUrl(v.file)))];

  const memory = new Map<string, Extract<ModelState, { kind: 'downloading' | 'failed' }>>(); // by URL
  const jobs = new Map<string, Job>(); // by URL
  const listeners = new Set<(model: string) => void>();
  const evicted = new Set<string>();
  let askedPersist = false;
  let opened: Promise<Cache> | undefined;

  const emit = (model: string) => notify(listeners, model);

  function lookup(ref: VariantRef) {
    const entry = catalogue.find((m) => m.id === ref.model);
    const file = entry?.variants[ref.variant]?.file;
    if (!entry || !file) throw new Error(`unknown model variant ${ref.model}#${ref.variant}`);
    return { entry, file, url: fileUrl(file) };
  }

  function loadSeen(): Set<string> {
    try {
      return new Set(JSON.parse(deps.storage?.getItem(SEEN_KEY) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  }
  /** Read, change, write: another tab may have changed the list since this page started. */
  function updateSeen(change: (seen: Set<string>) => void) {
    const seen = loadSeen();
    change(seen);
    try {
      deps.storage?.setItem(SEEN_KEY, JSON.stringify([...seen].sort()));
    } catch {
      // storage full or blocked: an eviction would show as absent, nothing worse
    }
  }

  /** The cache, after the start-up work: migration, sweep, eviction check. Runs once, on first use; a failed
   * start is tried again on the next call. */
  function cache(): Promise<Cache> {
    return (opened ??= start().catch((e: unknown) => {
      opened = undefined;
      throw e;
    }));
  }

  async function start(): Promise<Cache> {
    if (!deps.caches) throw new Error('the Cache API is unavailable here (it needs HTTPS or localhost)');
    const c = await deps.caches.open(CACHE);
    await migrate(c);
    // Sweep: a revision bump or a move to the mirror would otherwise leave old files behind, invisible and
    // counted against the quota.
    for (const req of await c.keys()) if (!files.has(req.url)) await c.delete(req);
    const seen = loadSeen();
    const present: string[] = [];
    for (const m of catalogue) {
      if ((await Promise.all(urlsOf(m).map((u) => c.match(u)))).some(Boolean)) present.push(m.id);
      else if (seen.has(m.id)) evicted.add(m.id); // on the list until downloaded again or dismissed
    }
    updateSeen((s) => present.forEach((id) => s.add(id)));
    return c;
  }

  /** v0 visitors have the default models in transformers.js's cache: copy what the catalogue names (checked like a
   * download; a bad entry is skipped and downloads normally later), then drop that cache so nothing is orphaned. */
  async function migrate(c: Cache) {
    if (!(await deps.caches.has(LEGACY_CACHE))) return;
    const legacy = await deps.caches.open(LEGACY_CACHE);
    for (const [url, file] of files) {
      try {
        const res = await legacy.match(url);
        if (!res || (await c.match(url))) continue;
        const bytes = new Uint8Array(await res.arrayBuffer());
        await verify(file, bytes);
        await c.put(url, new Response(bytes));
      } catch {
        // unreadable or corrupt entry, or no room: this file downloads normally when it is needed
      }
    }
    await deps.caches.delete(LEGACY_CACHE);
  }

  /** Streams the file into a buffer of the catalogue size, so progress has a total and nothing is resized. */
  async function fetchFile(
    url: string,
    file: ModelFile,
    signal: AbortSignal,
    onLoaded: (loaded: number) => void,
  ): Promise<Uint8Array<ArrayBuffer>> {
    let res: Response;
    try {
      // no-store: the Cache API keeps the file; the HTTP cache would keep a second copy on disk
      res = await deps.fetch(url, { signal, cache: 'no-store' });
    } catch (e) {
      throw signal.aborted ? e : new DownloadFailed('network', String(e));
    }
    // A 404 (a repo gone) is `network` too: the contract has no closer reason, and the mirror is the cure.
    if (!res.ok || !res.body) {
      void res.body?.cancel();
      throw new DownloadFailed('network', `HTTP ${res.status}`);
    }
    const buf = new Uint8Array(file.bytes);
    const reader = res.body.getReader();
    let loaded = 0;
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (e) {
        throw signal.aborted ? e : new DownloadFailed('network', String(e));
      }
      if (chunk.done) break;
      if (loaded + chunk.value.length > buf.length) {
        void reader.cancel();
        throw new DownloadFailed('integrity', `more than the catalogue's ${file.bytes} bytes`);
      }
      buf.set(chunk.value, loaded);
      loaded += chunk.value.length;
      onLoaded(loaded);
    }
    return buf.subarray(0, loaded);
  }

  function startJob(entry: ModelEntry, file: ModelFile, url: string): Job {
    const job: Job = { abort: new AbortController(), listeners: new Set(), done: Promise.resolve() };
    // A cancelled job can still be settling when a new one starts: only the current one may touch the maps.
    const current = () => jobs.get(url) === job;
    const progress = (loaded: number) => {
      memory.set(url, { kind: 'downloading', loaded, total: file.bytes });
      notify(job.listeners, { loaded, total: file.bytes });
      emit(entry.id);
    };
    job.done = (async () => {
      const c = await cache();
      if (await c.match(url)) return;
      if (entry.tier === 'web-optional' && !askedPersist) {
        askedPersist = true;
        // Firefox prompts; Chrome and Safari decide silently, and the answer changes nothing here. Called inside
        // a promise so that a missing navigator.storage (a synchronous throw) is ignored like a refusal.
        void Promise.resolve()
          .then(deps.persist)
          .catch(() => {});
      }
      notify(job.listeners, { loaded: 0, total: file.bytes }); // the total, before the first byte
      const bytes = await fetchFile(url, file, job.abort.signal, progress);
      await verify(file, bytes);
      job.abort.signal.throwIfAborted(); // cancelled while hashing: store nothing
      try {
        await c.put(url, new Response(bytes));
      } catch (e) {
        // the reported quota cannot predict this (local.md §4), so it is only known on write
        if ((e as Error).name === 'QuotaExceededError') throw new DownloadFailed('quota', String(e));
        throw e;
      }
      updateSeen((s) => s.add(entry.id));
      evicted.delete(entry.id);
    })()
      .then(
        () => {
          if (current()) memory.delete(url);
        },
        (e: unknown) => {
          if (job.abort.signal.aborted) {
            if (current()) memory.delete(url);
            throw new Cancelled();
          }
          const reason = e instanceof DownloadFailed ? e.reason : 'network';
          if (current()) memory.set(url, { kind: 'failed', reason });
          throw new ModelLoadFailed(`${entry.label}: download failed (${reason})`, { cause: e });
        },
      )
      .finally(() => {
        if (current()) jobs.delete(url);
        emit(entry.id);
      });
    // Callers see a failure through their own await, everyone else through state(); a job whose callers all
    // detached must not surface as an unhandled rejection.
    job.done.catch(() => {});
    jobs.set(url, job);
    // the state is `downloading` from the call on, not from the first byte (a retry must not show the old error)
    memory.set(url, { kind: 'downloading', loaded: 0, total: file.bytes });
    emit(entry.id);
    return job;
  }

  return {
    async state(ref) {
      const { entry, url } = lookup(ref);
      const mem = memory.get(url);
      if (mem?.kind === 'downloading') return mem;
      if (await (await cache()).match(url)) return { kind: 'ready' };
      if (mem) return mem;
      return evicted.has(entry.id) ? { kind: 'evicted' } : { kind: 'absent' };
    },

    async download(ref, onProgress, signal) {
      const { entry, file, url } = lookup(ref);
      if (signal?.aborted) throw new Cancelled();
      // registered before the first await, so two calls in the same tick share the job; a cancelled one is not
      // joined, since this caller did not cancel
      const live = jobs.get(url);
      const job = live && !live.abort.signal.aborted ? live : startJob(entry, file, url);
      job.listeners.add(onProgress);
      try {
        await detach(job.done, signal);
      } finally {
        job.listeners.delete(onProgress);
      }
    },

    cancel(ref) {
      jobs.get(lookup(ref).url)?.abort.abort();
    },

    async read(ref) {
      const { entry, file, url } = lookup(ref);
      const res = await (await cache()).match(url);
      if (!res) throw new ModelNotInstalled(entry.id, file.bytes);
      return new Uint8Array(await res.arrayBuffer());
    },

    async remove(model) {
      const entry = catalogue.find((m) => m.id === model);
      if (!entry) throw new Error(`unknown model ${model}`);
      const c = await cache();
      for (const url of urlsOf(entry)) {
        const job = jobs.get(url);
        job?.abort.abort();
        await job?.done.catch(() => {}); // settled, so it cannot store the file after the delete below
        memory.delete(url);
        await c.delete(url);
      }
      updateSeen((s) => s.delete(model));
      evicted.delete(model);
      emit(model);
    },

    dismiss(model) {
      if (!evicted.delete(model)) return;
      updateSeen((s) => s.delete(model));
      emit(model);
    },

    async usedBytes() {
      const c = await cache();
      let sum = 0;
      for (const [url, file] of files) if (await c.match(url)) sum += file.bytes;
      return sum;
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
