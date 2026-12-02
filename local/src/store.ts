// Model files on disk (docs/spec/local.md §8): <home>/models/<id>/<revision>/<path>, home being DEPTH_ATLAS_HOME or
// ~/.depth-atlas. The server and the CLI share this store. Whether a file is installed is never recorded, always
// read from the disk (the file exists with the catalogue's size), so `models rm` in a shell and the app agree.
// Downloads go to `<file>.part`, are checked against the catalogue's sha256, then renamed; an interrupted download
// (a dropped connection, a killed process) resumes from the .part with an HTTP range request.
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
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

/** Hugging Face and its CDN hosts: the only places a download may go, redirects included. */
const isHuggingFace = (u: URL) =>
  u.protocol === 'https:' &&
  (u.hostname === 'huggingface.co' ||
    u.hostname.endsWith('.huggingface.co') ||
    u.hostname.endsWith('.hf.co'));

/** Any error as a DownloadFailed: a full disk is `quota`, the rest `network` (a retry may work). A disk error's
 * message would name the user's home folder, and it reaches the page: only its code is kept. */
function asFailure(e: unknown): DownloadFailed {
  if (e instanceof DownloadFailed) return e;
  const code = (e as NodeJS.ErrnoException).code;
  const reason = code === 'ENOSPC' || code === 'EDQUOT' ? 'quota' : 'network';
  const message = code ? `disk error ${code}` : e instanceof Error ? e.message : String(e);
  return new DownloadFailed(reason, message, { cause: e });
}

/** Another process holds the lock of a file of this model. */
export class Busy extends Error {
  override name = 'Busy';
}

/** A holder touches its lock every 10 s; one untouched for 30 s was left by a process that is gone (killed). */
const LOCK_TOUCH_MS = 10_000;
const LOCK_STALE_MS = 30_000;

async function isLockHeld(lock: string): Promise<boolean> {
  const s = await stat(lock).catch(() => undefined);
  return !!s && Date.now() - s.mtimeMs < LOCK_STALE_MS;
}

/** Creates the lock if there is none (`wx`: atomic on every file system). */
async function tryLock(lock: string, id: string): Promise<boolean> {
  try {
    await writeFile(lock, id, { flag: 'wx' });
    return true;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw e;
  }
}

/**
 * Runs `fn` holding `<path>.lock`: serve and the CLI share the models folder, and two processes appending to one
 * .part would mix their bytes. A stale lock is taken over; the lock is released only if it is still this one.
 */
async function withFileLock<T>(path: string, fn: () => Promise<T>): Promise<T> {
  await mkdir(dirname(path), { recursive: true });
  const lock = `${path}.lock`;
  const id = `${process.pid} ${randomUUID()}`;
  // no folder in the message: it reaches the page
  const busy = () =>
    new Busy(
      `another depth-atlas process is downloading ${basename(path)} (its .lock is ignored after 30 s)`,
    );
  if (!(await tryLock(lock, id))) {
    const stale = await readFile(lock, 'utf8').catch(() => undefined);
    if (await isLockHeld(lock)) throw busy();
    // Move it aside, then make sure what moved is the stale lock: another process taking over at the same time
    // may already have put its own in place, which goes back.
    const aside = `${lock}.${randomUUID()}`;
    if (
      !(await rename(lock, aside).then(
        () => true,
        () => false,
      ))
    )
      throw busy();
    if ((await readFile(aside, 'utf8').catch(() => undefined)) !== stale) {
      await rename(aside, lock).catch(() => {});
      throw busy();
    }
    await rm(aside, { force: true });
    if (!(await tryLock(lock, id))) throw busy();
  }
  const touch = setInterval(() => {
    const now = new Date();
    void utimes(lock, now, now).catch(() => {});
  }, LOCK_TOUCH_MS);
  touch.unref();
  try {
    return await fn();
  } finally {
    clearInterval(touch);
    if ((await readFile(lock, 'utf8').catch(() => undefined)) === id) await rm(lock, { force: true });
  }
}

export function createDiskStore(opts: DiskStoreOptions) {
  const root = resolve(opts.root);
  const catalogue = opts.catalogue ?? CATALOGUE;
  const doFetch = opts.fetch ?? fetch;
  const jobs = new Map<string, Job>(); // by disk path
  const failed = new Map<string, FailReason>(); // last failure per disk path, for this process only
  const removing = new Map<string, Promise<boolean>>(); // by model id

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

  /** GET from Hugging Face, following redirects only to Hugging Face hosts (it sends files on to its CDN, *.hf.co). */
  async function fetchHf(url: string, init: RequestInit): Promise<Response> {
    for (let hops = 0; hops <= 5; hops++) {
      const u = new URL(url);
      if (!isHuggingFace(u)) throw new DownloadFailed('network', `refusing to download from ${u.origin}`);
      const res = await doFetch(u.href, { ...init, redirect: 'manual' });
      const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
      if (!next) return res;
      void res.body?.cancel();
      url = new URL(next, u).href;
    }
    throw new DownloadFailed('network', 'too many redirects');
  }

  /** Downloads into `<path>.part`, resuming what is there, then checks size and sha256 and renames. */
  async function fetchFile(
    file: ModelFile,
    path: string,
    signal: AbortSignal,
    onLoaded: (n: number) => void,
  ) {
    const part = `${path}.part`;
    let have = Math.max(0, await size(part));
    if (have > file.bytes) have = 0; // not ours: start over

    if (have < file.bytes) {
      const res = await fetchHf(fileUrl(file), { signal, headers: have ? { Range: `bytes=${have}-` } : {} });
      if (have > 0 && !(res.status === 206 && rangeStart(res) === have)) {
        if (res.status !== 200) {
          // an answer that does not continue the .part (416, another range): the next try starts from zero
          void res.body?.cancel();
          await rm(part, { force: true });
          throw new DownloadFailed('network', `HTTP ${res.status} to a range request`);
        }
        have = 0; // the server ignored the range: take the full response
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
          await out.write(value);
          have += value.length;
          onLoaded(have);
        }
      } catch (e) {
        void reader.cancel().catch(() => {});
        throw e; // a network error keeps the .part: the next try resumes
      } finally {
        await out.close();
      }
      if (have < file.bytes) throw new DownloadFailed('network', `the connection ended at ${have} bytes`);
    }

    // Hashed from the disk, not from the bytes as they came: that is the file the app will read.
    if ((await size(part)) !== file.bytes) throw new DownloadFailed('integrity', 'wrong size on disk');
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(part)) hash.update(chunk as Buffer);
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
    const part = `${path}.part`;
    job.done = withFileLock(path, async () => {
      try {
        await fetchFile(file, path, job.abort.signal, (loaded) => {
          job.loaded = loaded;
          notify(job.listeners, { loaded, total: file.bytes });
        });
      } catch (e) {
        // cleaned up while this process still holds the lock: a cancel keeps nothing, and resuming corrupt bytes
        // would fail the same way again
        if (job.abort.signal.aborted) {
          await rm(part, { force: true });
          throw new Cancelled();
        }
        const failure = asFailure(e);
        if (failure.reason === 'integrity') await rm(part, { force: true });
        throw failure;
      }
    })
      .then(
        () => {
          failed.delete(path);
        },
        (e: unknown) => {
          const failure = e instanceof Cancelled ? e : asFailure(e);
          if (failure instanceof DownloadFailed) failed.set(path, failure.reason);
          throw failure;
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
    let job: Job;
    for (;;) {
      // a removal of the model, or a cancelled download of this file (deleting its .part), settles first
      const removal = removing.get(ref.model);
      if (removal) await removal.catch(() => {});
      const running = jobs.get(path);
      const stopping = running?.abort.signal.aborted;
      if (stopping) await running!.done.catch(() => {});
      if (removal || stopping) continue;
      if (running) job = running;
      else if (await isReady(file, path)) return;
      else if (removing.has(ref.model) || jobs.has(path))
        continue; // changed while checking: look again
      else job = startJob(file, path);
      break;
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

    /** Stops the model's downloads and deletes its folder. False if there was nothing on disk. Downloads of the
     * model asked for meanwhile wait for it. */
    async remove(model: ModelEntry): Promise<boolean> {
      const removal = (async () => {
        const busy = filesOf(model).flatMap(({ path }) => jobs.get(path) ?? []);
        for (const job of busy) job.abort.abort();
        await Promise.all(busy.map((job) => job.done.catch(() => {})));
        // a download in another process (serve, or the CLI) would write into the folder after it is gone
        for (const { path } of filesOf(model))
          if (await isLockHeld(`${path}.lock`))
            throw new Busy(
              `${model.id} is being downloaded by another depth-atlas process; try again after it`,
            );
        for (const { path } of filesOf(model)) failed.delete(path);
        const dir = join(root, model.id);
        const existed = (await stat(dir).catch(() => undefined))?.isDirectory() ?? false;
        await rm(dir, { recursive: true, force: true });
        return existed;
      })();
      removing.set(model.id, removal);
      try {
        return await removal;
      } finally {
        if (removing.get(model.id) === removal) removing.delete(model.id);
      }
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
