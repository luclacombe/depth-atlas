// Model files on disk (docs/spec/local.md §8): <home>/models/<id>/<revision>/<path>, home being DEPTH_ATLAS_HOME or
// ~/.depth-atlas. The server and the CLI share this store. Whether a file is installed is never recorded, always
// read from the disk (the file exists with the catalogue's size), so `models rm` in a shell and the app agree.
// Downloads go to `<file>.part`, are checked against the catalogue's sha256, then renamed; an interrupted download
// (a dropped connection, a killed process) resumes from the .part with an HTTP range request.
import { createHash, type Hash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, rename, rm, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import type { ModelState, VariantRef } from '@/core/models';
import { Cancelled } from '@/core/signals-api';
import { CATALOGUE, fileUrl, type ModelEntry, type ModelFile } from '@/models/catalogue';
import type { ModelsDoc } from '@/models/local-store';

export type FailReason = Extract<ModelState, { kind: 'failed' }>['reason'];

export class DownloadFailed extends Error {
  override name = 'DownloadFailed';
  constructor(
    readonly reason: FailReason,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** DEPTH_ATLAS_HOME, or ~/.depth-atlas: everything the package writes lives under it. */
export function homeDir(env: Record<string, string | undefined>): string {
  return resolve(env.DEPTH_ATLAS_HOME || join(homedir(), '.depth-atlas'));
}

export const modelsDir = (home: string) => join(home, 'models');

type Progress = (p: { loaded: number; total: number }) => void;

/** One download per file on disk, shared by every caller (two variants can name the same file: TEED, MODNet). */
interface Job {
  abort: AbortController;
  listeners: Set<Progress>;
  loaded: number;
  done: Promise<void>;
}

export interface DiskStoreOptions {
  /** The models folder (modelsDir(homeDir(env))). */
  root: string;
  /** Tests stub it, and record that only catalogue URLs are fetched. */
  fetch?: typeof fetch;
  /** Tests pass a catalogue of small files. */
  catalogue?: readonly ModelEntry[];
}

export type DiskStore = ReturnType<typeof createDiskStore>;

const size = (path: string) =>
  stat(path).then(
    (s) => (s.isFile() ? s.size : -1),
    (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT') return -1;
      throw e;
    },
  );

/** Listeners belong to callers (an SSE response, a progress line): one that throws must not fail the download. */
function notify(fns: Iterable<Progress>, p: { loaded: number; total: number }) {
  for (const fn of fns)
    try {
      fn(p);
    } catch {
      // a closed response; the download goes on for the others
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

/** `bytes N-M/T` -> N, or undefined. */
function rangeStart(res: Response): number | undefined {
  const m = /^bytes (\d+)-\d+\/\d+$/.exec(res.headers.get('content-range') ?? '');
  return m ? Number(m[1]) : undefined;
}

export function createDiskStore(opts: DiskStoreOptions) {
  const root = resolve(opts.root);
  const catalogue = opts.catalogue ?? CATALOGUE;
  const doFetch = opts.fetch ?? fetch;
  const jobs = new Map<string, Job>(); // by disk path
  const failed = new Map<string, FailReason>(); // last failure per disk path, for this process only

  function entry(id: string): ModelEntry | undefined {
    return catalogue.find((m) => m.id === id);
  }

  /** Where a catalogue file lives. Catalogue data, never request data, but checked to stay inside the folder. */
  function pathOf(model: ModelEntry, file: ModelFile): string {
    const path = join(root, model.id, file.revision, ...file.path.split('/'));
    if (!path.startsWith(root + sep))
      throw new Error(`catalogue path outside the models folder: ${file.path}`);
    return path;
  }

  function lookup(ref: VariantRef) {
    const model = entry(ref.model);
    const file = model?.variants[ref.variant]?.file;
    if (!model || !file) throw new Error(`unknown model variant ${ref.model}#${ref.variant}`);
    return { model, file, path: pathOf(model, file) };
  }

  /** The model's distinct files (variants can share one). */
  function filesOf(model: ModelEntry): { file: ModelFile; path: string }[] {
    const byPath = new Map(model.variants.map((v) => [pathOf(model, v.file), v.file]));
    return [...byPath].map(([path, file]) => ({ file, path }));
  }

  const isReady = async (file: ModelFile, path: string) => (await size(path)) === file.bytes;

  async function fileState(file: ModelFile, path: string): Promise<ModelState> {
    const job = jobs.get(path);
    if (job) return { kind: 'downloading', loaded: job.loaded, total: file.bytes };
    if (await isReady(file, path)) return { kind: 'ready' };
    const reason = failed.get(path);
    return reason ? { kind: 'failed', reason } : { kind: 'absent' }; // a .part alone counts as absent
  }

  /** Downloads into `<path>.part`, resuming what is there, then checks size and sha256 and renames. */
  async function fetchFile(
    file: ModelFile,
    path: string,
    signal: AbortSignal,
    onLoaded: (n: number) => void,
  ) {
    await mkdir(dirname(path), { recursive: true });
    const part = `${path}.part`;
    let have = Math.max(0, await size(part));
    if (have > file.bytes) have = 0; // not ours: start over
    let hash: Hash = createHash('sha256');
    if (have > 0) for await (const chunk of createReadStream(part, { end: have - 1 })) hash.update(chunk);

    if (have < file.bytes) {
      let res: Response;
      try {
        res = await doFetch(fileUrl(file), { signal, headers: have ? { Range: `bytes=${have}-` } : {} });
      } catch (e) {
        throw signal.aborted ? e : new DownloadFailed('network', String(e), { cause: e });
      }
      if (have > 0 && !(res.status === 206 && rangeStart(res) === have)) {
        // the server ignored the range (200) or answered another one: take a full response from the start
        if (res.status !== 200) {
          void res.body?.cancel();
          throw new DownloadFailed('network', `HTTP ${res.status} for a range request`);
        }
        have = 0;
        hash = createHash('sha256');
      }
      if (!res.ok || !res.body) {
        void res.body?.cancel();
        // a 404 (a repo gone) is `network` too: the contract has no closer reason
        throw new DownloadFailed('network', `HTTP ${res.status}`);
      }
      onLoaded(have);
      // Each chunk is on disk before the next is read, so a dropped connection keeps everything received.
      const reader = res.body.getReader();
      const out = await open(part, have ? 'a' : 'w');
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (have + value.length > file.bytes)
            throw new DownloadFailed('integrity', `more than the catalogue's ${file.bytes} bytes`);
          hash.update(value);
          await out.write(value);
          have += value.length;
          onLoaded(have);
        }
      } catch (e) {
        void reader.cancel().catch(() => {});
        if (signal.aborted || e instanceof DownloadFailed) throw e;
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOSPC' || code === 'EDQUOT')
          throw new DownloadFailed('quota', String(e), { cause: e });
        throw new DownloadFailed('network', String(e), { cause: e }); // the .part stays: the next try resumes
      } finally {
        await out.close();
      }
      if (have < file.bytes) throw new DownloadFailed('network', `the connection ended at ${have} bytes`);
    }

    if (hash.digest('hex') !== file.sha256) throw new DownloadFailed('integrity', 'sha256 mismatch');
    await rename(part, path);
  }

  function startJob(file: ModelFile, path: string): Job {
    const job: Job = {
      abort: new AbortController(),
      listeners: new Set(),
      loaded: 0,
      done: Promise.resolve(),
    };
    const current = () => jobs.get(path) === job;
    job.done = fetchFile(file, path, job.abort.signal, (loaded) => {
      job.loaded = loaded;
      notify(job.listeners, { loaded, total: file.bytes });
    })
      .then(
        () => {
          failed.delete(path);
        },
        async (e: unknown) => {
          if (job.abort.signal.aborted) {
            await rm(`${path}.part`, { force: true }); // cancelled: keep nothing
            throw new Cancelled();
          }
          const reason = e instanceof DownloadFailed ? e.reason : 'network';
          if (reason === 'integrity') await rm(`${path}.part`, { force: true }); // resuming would keep bad bytes
          failed.set(path, reason);
          throw e;
        },
      )
      .finally(() => {
        if (current()) jobs.delete(path);
      });
    job.done.catch(() => {}); // callers see failures through their own await
    jobs.set(path, job);
    failed.delete(path);
    return job;
  }

  /** Downloads one file (shared with other callers of the same file). `signal` only detaches this caller. */
  async function download(ref: VariantRef, onProgress: Progress, signal?: AbortSignal): Promise<void> {
    const { file, path } = lookup(ref);
    if (signal?.aborted) throw new Cancelled();
    // a cancelled download settles (and deletes its .part) before a new one may write that .part
    const cancelled = jobs.get(path);
    if (cancelled?.abort.signal.aborted) await cancelled.done.catch(() => {});
    let job = jobs.get(path);
    if (!job) {
      if (await isReady(file, path)) return;
      job = jobs.get(path) ?? startJob(file, path); // another caller may have started it meanwhile
    }
    job.listeners.add(onProgress);
    try {
      await detach(job.done, signal);
    } finally {
      job.listeners.delete(onProgress);
    }
  }

  return {
    root,
    catalogue,
    entry,
    pathOf,
    filesOf,
    download,

    state: (ref: VariantRef) => {
      const { file, path } = lookup(ref);
      return fileState(file, path);
    },

    /** Stops the shared download of this variant's file and deletes its .part. */
    cancel(ref: VariantRef) {
      jobs.get(lookup(ref).path)?.abort.abort();
    },

    /** Every file of the model, one after the other (`models pull`). */
    async pull(model: ModelEntry, onProgress: (p: { file: string; loaded: number; total: number }) => void) {
      const done = new Set<string>();
      for (const [i, v] of model.variants.entries()) {
        const path = pathOf(model, v.file);
        if (done.has(path)) continue; // a file two variants share
        done.add(path);
        await download({ model: model.id, variant: i }, (p) => onProgress({ file: v.file.path, ...p }));
      }
    },

    /** Stops the model's downloads and deletes its folder. False if there was nothing on disk. */
    async remove(model: ModelEntry): Promise<boolean> {
      const dir = join(root, model.id);
      const busy = filesOf(model).flatMap(({ path }) => jobs.get(path) ?? []);
      for (const job of busy) job.abort.abort();
      await Promise.all(busy.map((job) => job.done.catch(() => {})));
      for (const { path } of filesOf(model)) failed.delete(path);
      const existed = (await stat(dir).catch(() => undefined))?.isDirectory() ?? false;
      await rm(dir, { recursive: true, force: true });
      return existed;
    },

    /** Every catalogue model with each variant's state: GET /api/models and `models list` (one source). */
    async list(): Promise<ModelsDoc> {
      let usedBytes = 0;
      const models: ModelsDoc['models'] = [];
      for (const m of catalogue) {
        const files = filesOf(m);
        const ready = await Promise.all(files.map(({ file, path }) => isReady(file, path)));
        files.forEach(({ file }, i) => (usedBytes += ready[i] ? file.bytes : 0));
        models.push({
          id: m.id,
          bytes: files.reduce((sum, f) => sum + f.file.bytes, 0),
          state: ready.every(Boolean) ? 'ready' : ready.some(Boolean) ? 'partial' : 'absent',
          variants: await Promise.all(
            m.variants.map(async (v) => ({
              backend: v.backend,
              dtype: v.dtype,
              bytes: v.file.bytes,
              path: `${m.id}/${v.file.revision}/${v.file.path}`,
              state: await fileState(v.file, pathOf(m, v.file)),
            })),
          ),
        });
      }
      return { schemaVersion: 1, usedBytes, models };
    },
  };
}
