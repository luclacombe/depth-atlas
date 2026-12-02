import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, readdir, stat, utimes, writeFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Cancelled } from '@/core/signals-api';
import { fileUrl } from '@/models/catalogue';
import { Busy, createDiskStore, homeDir, modelsDir, type DiskStore } from '../src/store';
import { A, B, BODY_A, BODY_B, CATALOGUE, CATALOGUE_URLS, stubHuggingFace, tempDir } from './helpers';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const alphaA = { model: 'alpha', variant: 0 };
const alphaA2 = { model: 'alpha', variant: 1 }; // the same file as alphaA
const alphaB = { model: 'alpha', variant: 2 };
const noop = () => {};

describe('home folder', () => {
  it('is ~/.depth-atlas unless DEPTH_ATLAS_HOME moves it', () => {
    expect(homeDir({})).toBe(join(homedir(), '.depth-atlas'));
    expect(homeDir({ DEPTH_ATLAS_HOME: '/srv/da' })).toBe('/srv/da');
    expect(modelsDir('/srv/da')).toBe('/srv/da/models');
  });
});

describe('disk store', () => {
  let hf: Awaited<ReturnType<typeof stubHuggingFace>>;
  let tmp: Awaited<ReturnType<typeof tempDir>>;
  let store: DiskStore;
  const pathA = () => join(tmp.dir, 'alpha', 'r1', 'onnx', 'a.onnx');

  beforeEach(async () => {
    hf = await stubHuggingFace();
    tmp = await tempDir();
    store = createDiskStore({ root: tmp.dir, fetch: hf.fetch, catalogue: CATALOGUE });
  });
  afterEach(async () => {
    await hf.close();
    await tmp.cleanup();
  });

  it('downloads to <id>/<revision>/<path> via .part, with progress, and only from catalogue URLs', async () => {
    const seen: number[] = [];
    let partSeen = false;
    await store.download(alphaA, ({ loaded, total }) => {
      seen.push(loaded);
      expect(total).toBe(BODY_A.length);
      if (loaded > 0 && loaded < total) partSeen ||= existsSync(`${pathA()}.part`) && !existsSync(pathA());
    });
    expect(partSeen).toBe(true);
    expect(sha(await readFile(pathA()))).toBe(A.sha256);
    expect(await readdir(dirname(pathA()))).toEqual(['a.onnx']); // the .part was renamed
    expect(seen.at(-1)).toBe(BODY_A.length);
    expect(hf.fetched).toEqual([fileUrl(A)]);
    expect(hf.fetched.every((u) => CATALOGUE_URLS.has(u))).toBe(true);
    expect(await store.state(alphaA)).toEqual({ kind: 'ready' });
    expect(await store.state(alphaA2)).toEqual({ kind: 'ready' }); // shares the file
    expect(await store.state(alphaB)).toEqual({ kind: 'absent' });
  });

  it('resumes after a dropped connection with a range request', async () => {
    hf.dropAfter(100_000);
    await expect(store.download(alphaA, noop)).rejects.toMatchObject({ reason: 'network' });
    expect((await stat(`${pathA()}.part`)).size).toBe(100_000); // kept for the next try
    expect(await store.state(alphaA)).toEqual({ kind: 'failed', reason: 'network' });

    const progress: number[] = [];
    await store.download(alphaA, (p) => progress.push(p.loaded));
    expect(hf.requests.map((r) => r.range)).toEqual([undefined, 'bytes=100000-']);
    expect(progress[0]).toBe(100_000); // counted from what was already there
    expect(sha(await readFile(pathA()))).toBe(A.sha256);
    expect(await store.state(alphaA)).toEqual({ kind: 'ready' });
  });

  it('resumes a .part left by a killed process', async () => {
    await mkdir(dirname(pathA()), { recursive: true });
    await writeFile(`${pathA()}.part`, BODY_A.subarray(0, 12_345));
    await store.download(alphaA, noop);
    expect(hf.requests.map((r) => r.range)).toEqual(['bytes=12345-']);
    expect(sha(await readFile(pathA()))).toBe(A.sha256);
  });

  it('finishes a complete .part without fetching', async () => {
    await mkdir(dirname(pathA()), { recursive: true });
    await writeFile(`${pathA()}.part`, BODY_A);
    await store.download(alphaA, noop);
    expect(hf.requests).toEqual([]);
    expect(await store.state(alphaA)).toEqual({ kind: 'ready' });
  });

  it('starts over when the server ignores the range', async () => {
    await mkdir(dirname(pathA()), { recursive: true });
    await writeFile(`${pathA()}.part`, new Uint8Array(5_000)); // wrong bytes: a 200 replaces them
    const real = hf.fetch;
    const noRange = createDiskStore({
      root: tmp.dir,
      catalogue: CATALOGUE,
      fetch: (input, init) => real(input, { ...init, headers: {} }),
    });
    await noRange.download(alphaA, noop);
    expect(sha(await readFile(pathA()))).toBe(A.sha256);
  });

  it('deletes the .part and keeps nothing when the sha256 does not match', async () => {
    hf.corrupt(true);
    await expect(store.download(alphaA, noop)).rejects.toMatchObject({ reason: 'integrity' });
    expect(await readdir(dirname(pathA()))).toEqual([]);
    expect(await store.state(alphaA)).toEqual({ kind: 'failed', reason: 'integrity' });
  });

  it('maps HTTP errors to network failures', async () => {
    hf.fail(500);
    await expect(store.download(alphaB, noop)).rejects.toMatchObject({
      reason: 'network',
      message: 'HTTP 500',
    });
  });

  it('shares one download between callers; a detached caller does not stop it', async () => {
    const leave = new AbortController();
    const first = store.download(alphaA, () => leave.abort(), leave.signal);
    const second = store.download(alphaA2, noop); // same file
    await expect(first).rejects.toBeInstanceOf(Cancelled);
    await second;
    expect(hf.requests).toHaveLength(1);
    expect(await store.state(alphaA)).toEqual({ kind: 'ready' });
  });

  it('cancel stops the shared download and keeps no .part', async () => {
    hf.stallAfter(1_000);
    const p = store.download(alphaA, ({ loaded }) => loaded > 0 && store.cancel(alphaA));
    await expect(p).rejects.toBeInstanceOf(Cancelled);
    expect(await readdir(dirname(pathA()))).toEqual([]);
    expect(await store.state(alphaA)).toEqual({ kind: 'absent' });
    await store.download(alphaA, noop); // and a new download works
    expect(await store.state(alphaA)).toEqual({ kind: 'ready' });
  });

  it('follows redirects only to Hugging Face hosts', async () => {
    hf.redirectTo(`https://us.cdn.hf.co${new URL(fileUrl(B)).pathname}`); // its CDN
    await store.download(alphaB, noop);
    expect(await store.state(alphaB)).toEqual({ kind: 'ready' });
    hf.redirectTo('https://evil.example/x.onnx');
    await expect(store.download(alphaA, noop)).rejects.toThrow(
      /refusing to download from https:\/\/evil\.example/,
    );
    hf.redirectTo('http://us.cdn.hf.co/x.onnx'); // not https
    await expect(store.download(alphaA, noop)).rejects.toThrow(/refusing/);
    expect(hf.fetched.filter((u) => !u.includes('.hf.co/'))).toEqual([fileUrl(B), fileUrl(A), fileUrl(A)]);
  });

  it('a .part that the server will not continue is dropped, so the next try starts from zero', async () => {
    await mkdir(dirname(pathA()), { recursive: true });
    await writeFile(`${pathA()}.part`, BODY_A.subarray(0, 1_000));
    hf.fail(416);
    await expect(store.download(alphaA, noop)).rejects.toMatchObject({ reason: 'network' });
    hf.fail(undefined);
    expect(await readdir(dirname(pathA()))).toEqual([]);
    await store.download(alphaA, noop);
    expect(hf.requests.at(-1)?.range).toBeUndefined();
    expect(await store.state(alphaA)).toEqual({ kind: 'ready' });
  });

  it('checks the sha256 of the file on disk: a complete .part with wrong bytes is deleted', async () => {
    await mkdir(dirname(pathA()), { recursive: true });
    await writeFile(
      `${pathA()}.part`,
      BODY_A.map((b) => b ^ 1),
    );
    await expect(store.download(alphaA, noop)).rejects.toMatchObject({ reason: 'integrity' });
    expect(await readdir(dirname(pathA()))).toEqual([]);
  });

  it('one process at a time per file: another store (another process) is refused while the lock is held', async () => {
    const other = createDiskStore({ root: tmp.dir, fetch: hf.fetch, catalogue: CATALOGUE });
    hf.stallAfter(1_000);
    let started!: () => void;
    const begun = new Promise<void>((r) => (started = r));
    const first = store.download(alphaA, ({ loaded }) => loaded > 0 && started());
    await begun;
    await expect(other.download(alphaA, noop)).rejects.toThrow(
      /another depth-atlas process is downloading a\.onnx/,
    );
    await expect(other.remove(CATALOGUE[0])).rejects.toBeInstanceOf(Busy); // nor delete it from under the download
    store.cancel(alphaA);
    await expect(first).rejects.toBeInstanceOf(Cancelled);
    await other.download(alphaA, noop); // the lock is gone with the download
    expect(await other.state(alphaA)).toEqual({ kind: 'ready' });
  });

  it('takes over a lock nobody has touched for 30 s (its process is gone)', async () => {
    await mkdir(dirname(pathA()), { recursive: true });
    await writeFile(`${pathA()}.lock`, '999999 left-behind');
    const old = new Date(Date.now() - 60_000); // not touched for a minute
    await utimes(`${pathA()}.lock`, old, old);
    await store.download(alphaA, noop);
    expect(await readdir(dirname(pathA()))).toEqual(['a.onnx']);
  });

  it('reports downloading with progress while a download runs', async () => {
    let during: unknown;
    await store.download(alphaB, () => void store.state(alphaB).then((s) => (during ??= s)));
    expect(during).toMatchObject({ kind: 'downloading', total: BODY_B.length });
  });

  it('pulls every distinct file of a model; lists states and used bytes; removes the folder', async () => {
    const files: string[] = [];
    await store.pull(CATALOGUE[0], (p) => p.loaded === p.total && files.push(p.file));
    expect(files).toEqual(['onnx/a.onnx', 'b.onnx']); // the shared file once
    const doc = await store.list();
    expect(doc.usedBytes).toBe(BODY_A.length + BODY_B.length);
    expect(doc.models.map((m) => [m.id, m.state])).toEqual([
      ['alpha', 'ready'],
      ['beta', 'absent'],
    ]);
    expect(doc.models[0].variants[2]).toEqual({
      backend: 'wasm',
      dtype: 'fp32',
      bytes: BODY_B.length,
      path: 'alpha/r1/b.onnx',
      state: { kind: 'ready' },
    });

    expect(await store.remove(CATALOGUE[0])).toBe(true);
    await expect(stat(join(tmp.dir, 'alpha'))).rejects.toThrow();
    expect(await store.remove(CATALOGUE[0])).toBe(false); // nothing left
    expect((await store.list()).models[0].state).toBe('absent');
  });

  it('a model with some files is partial', async () => {
    await store.download(alphaB, noop);
    expect((await store.list()).models[0].state).toBe('partial');
  });

  it('a download asked for during a removal waits for it, then runs', async () => {
    hf.stallAfter(1_000);
    let later: Promise<void> | undefined;
    const first = store.download(alphaA, ({ loaded }) => {
      if (loaded === 0 || later) return;
      void store.remove(CATALOGUE[0]);
      later = store.download(alphaA, noop); // while the removal runs
    });
    await expect(first).rejects.toBeInstanceOf(Cancelled);
    await later;
    expect(await store.state(alphaA)).toEqual({ kind: 'ready' });
  });

  it('remove stops a running download first', async () => {
    let removed: Promise<boolean> | undefined;
    const p = store.download(
      alphaA,
      ({ loaded }) => void (loaded > 0 && (removed ??= store.remove(CATALOGUE[0]))),
    );
    await expect(p).rejects.toBeInstanceOf(Cancelled);
    expect(await removed).toBe(true);
    await expect(stat(join(tmp.dir, 'alpha'))).rejects.toThrow();
  });
});
