// The local package's ModelStore (docs/spec/local.md §8, engine.md §7.2): model files live on disk, owned by the
// local server (local/src/server.ts), which downloads them from Hugging Face. The page never contacts Hugging Face
// (the VITE_LOCAL build's CSP allows 'self' only); it asks the server for states, drives downloads through its API
// and reads files from its /models/ folder. This file also defines that API's shapes, which the server imports, so
// the two sides cannot drift apart.
import type { ModelState, ModelStore, VariantRef } from '../core/models';
import { Cancelled, ModelLoadFailed, ModelNotInstalled } from '../core/signals-api';
import { CATALOGUE, type ModelEntry, type ModelFile } from './catalogue';

/** The server puts its per-run token in the page it serves; state-changing calls send it back in this header. */
export const TOKEN_META = 'depth-atlas-token';
export const TOKEN_HEADER = 'X-Depth-Atlas-Token';

/** Where the server serves a model file (its disk layout: <models>/<id>/<revision>/<path>). */
export const modelFilePath = (model: string, f: Pick<ModelFile, 'revision' | 'path'>) =>
  `/models/${model}/${f.revision}/${f.path}`;

/** GET /api/models: every catalogue model with the state of each variant on disk. */
export interface ModelsDoc {
  schemaVersion: 1;
  /** Sum of the catalogue sizes of the files present (a file two variants share counts once). */
  usedBytes: number;
  models: {
    id: string;
    /** Every distinct file of the model, which `models pull` downloads. */
    bytes: number;
    /** ready: every file present; partial: some. */
    state: 'ready' | 'partial' | 'absent';
    variants: { backend: string; dtype: string; bytes: number; path: string; state: ModelState }[];
  }[];
}

/** POST /api/models/:id/download?variant=n answers with server-sent events, one JSON object per `data:` line. */
export type DownloadEvent =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'done' }
  | { type: 'cancelled' }
  | { type: 'failed'; reason: Extract<ModelState, { kind: 'failed' }>['reason']; message: string };

export interface LocalStoreDeps {
  fetch: typeof fetch;
  /** The token from the page's <meta name="depth-atlas-token">. */
  token: string;
  /** '' in the page (same origin); tests pass the server's origin. */
  base?: string;
  /** Tests pass a catalogue of small files. */
  catalogue?: readonly ModelEntry[];
}

type Progress = (p: { loaded: number; total: number }) => void;

/** One download stream per variant, shared by every caller in this page, as in the browser store. */
interface Job {
  abort: AbortController;
  listeners: Set<Progress>;
  done: Promise<void>;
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

/** The events of a server-sent event stream (only `data:` lines matter here). */
async function* events(body: ReadableStream<Uint8Array>): AsyncGenerator<DownloadEvent> {
  const reader = body.getReader();
  const text = new TextDecoder();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += text.decode(value, { stream: true });
    for (let end = buf.indexOf('\n\n'); end >= 0; end = buf.indexOf('\n\n')) {
      const data = buf
        .slice(0, end)
        .split('\n')
        .filter((l) => l.startsWith('data: '))
        .map((l) => l.slice('data: '.length))
        .join('\n');
      buf = buf.slice(end + 2);
      if (data) yield JSON.parse(data) as DownloadEvent;
    }
  }
}

export function createLocalStore(deps: LocalStoreDeps): ModelStore {
  const catalogue = deps.catalogue ?? CATALOGUE;
  const base = deps.base ?? '';
  const jobs = new Map<string, Job>(); // by `${model}#${variant}`
  const listeners = new Set<(model: string) => void>();
  const emit = (model: string) => notify(listeners, model);

  function lookup(ref: VariantRef) {
    const entry = catalogue.find((m) => m.id === ref.model);
    const file = entry?.variants[ref.variant]?.file;
    if (!entry || !file) throw new Error(`unknown model variant ${ref.model}#${ref.variant}`);
    return { entry, file };
  }

  const api = (path: string, init: RequestInit = {}) =>
    deps.fetch(base + path, { ...init, headers: { [TOKEN_HEADER]: deps.token }, cache: 'no-store' });
  const action = (ref: VariantRef, verb: 'download' | 'cancel') =>
    `/api/models/${encodeURIComponent(ref.model)}/${verb}?variant=${ref.variant}`;

  async function list(): Promise<ModelsDoc> {
    const res = await api('/api/models');
    if (!res.ok) throw new Error(`the local server answered HTTP ${res.status}`);
    return (await res.json()) as ModelsDoc;
  }

  function startJob(ref: VariantRef, entry: ModelEntry, key: string): Job {
    const job: Job = { abort: new AbortController(), listeners: new Set(), done: Promise.resolve() };
    const failed = (why: string, cause?: unknown) =>
      new ModelLoadFailed(`${entry.label}: download failed (${why})`, { cause });
    job.done = (async () => {
      let res: Response;
      try {
        res = await api(action(ref, 'download'), { method: 'POST', signal: job.abort.signal });
      } catch (e) {
        throw failed('network', e); // the local server stopped
      }
      if (!res.ok || !res.body) throw failed(`HTTP ${res.status}`);
      for await (const ev of events(res.body)) {
        if (ev.type === 'progress') {
          notify(job.listeners, ev);
          emit(entry.id);
        } else if (ev.type === 'done') return;
        else if (ev.type === 'cancelled') throw new Cancelled();
        else throw failed(ev.reason, new Error(ev.message));
      }
      throw failed('network'); // the stream ended without an outcome: the server stopped
    })().finally(() => {
      jobs.delete(key);
      emit(entry.id);
    });
    // callers see a failure through their own await; a job whose callers all detached must not surface as an
    // unhandled rejection
    job.done.catch(() => {});
    jobs.set(key, job);
    emit(entry.id);
    return job;
  }

  return {
    async state(ref) {
      lookup(ref);
      const s = (await list()).models.find((m) => m.id === ref.model)?.variants[ref.variant]?.state;
      if (!s) throw new Error(`the local server does not know ${ref.model}#${ref.variant}`);
      return s;
    },

    async download(ref, onProgress, signal) {
      const { entry } = lookup(ref);
      if (signal?.aborted) throw new Cancelled();
      const key = `${ref.model}#${ref.variant}`;
      // registered before the first await, so two calls in the same tick share the stream
      const job = jobs.get(key) ?? startJob(ref, entry, key);
      job.listeners.add(onProgress);
      try {
        await detach(job.done, signal);
      } finally {
        job.listeners.delete(onProgress);
      }
    },

    cancel(ref) {
      lookup(ref);
      // the server stops the download for every caller; this page's stream then ends with `cancelled`
      void api(action(ref, 'cancel'), { method: 'POST' }).catch(() => {});
    },

    async read(ref) {
      const { entry, file } = lookup(ref);
      const res = await deps.fetch(base + modelFilePath(entry.id, file), { cache: 'no-store' });
      if (res.status === 404) throw new ModelNotInstalled(entry.id, file.bytes);
      if (!res.ok) throw new Error(`the local server answered HTTP ${res.status} for ${entry.id}`);
      return new Uint8Array(await res.arrayBuffer());
    },

    async remove(model) {
      if (!catalogue.some((m) => m.id === model)) throw new Error(`unknown model ${model}`);
      const res = await api(`/api/models/${encodeURIComponent(model)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`the local server answered HTTP ${res.status}`);
      emit(model);
    },

    // Files on disk are never evicted, so there is nothing to dismiss.
    dismiss() {},

    async usedBytes() {
      return (await list()).usedBytes;
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
