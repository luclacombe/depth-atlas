// The local store against a fake server (fetch). local/test/server.test.ts runs it against the real one.
import { describe, expect, it, vi } from 'vitest';
import { Cancelled, ModelLoadFailed, ModelNotInstalled } from '@/core/signals-api';
import type { ModelEntry } from './catalogue';
import {
  TOKEN_HEADER,
  createLocalStore,
  modelFilePath,
  type DownloadEvent,
  type ModelsDoc,
} from './local-store';

const FILE = { repo: 'test/repo', revision: 'r1', path: 'onnx/a.onnx', bytes: 6, sha256: '' };
const CATALOGUE: ModelEntry[] = [
  {
    id: 'alpha',
    task: 'depth',
    label: 'Alpha',
    summary: '',
    tier: 'web-default',
    licence: { spdx: 'MIT', url: '', attribution: '' },
    upstream: '',
    variants: [{ backend: 'wasm', dtype: 'fp32', file: FILE }],
    speed: [],
  },
];
const REF = { model: 'alpha', variant: 0 };

const LIST: ModelsDoc = {
  schemaVersion: 1,
  usedBytes: 6,
  models: [
    {
      id: 'alpha',
      bytes: 6,
      state: 'ready',
      variants: [
        { backend: 'wasm', dtype: 'fp32', bytes: 6, path: 'alpha/r1/onnx/a.onnx', state: { kind: 'ready' } },
      ],
    },
  ],
};

/** A server-sent event body cut into arbitrary pieces, as the network may deliver it. */
function sse(events: DownloadEvent[], pieceSize = 7): Response {
  const text = new TextEncoder().encode(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''));
  let at = 0;
  return new Response(
    new ReadableStream<Uint8Array>({
      pull(c) {
        if (at >= text.length) return c.close();
        c.enqueue(text.slice(at, (at += pieceSize)));
      },
    }),
    { headers: { 'Content-Type': 'text/event-stream' } },
  );
}

function setup(routes: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    return routes(url, init);
  });
  const store = createLocalStore({ fetch, token: 'tok', catalogue: CATALOGUE });
  return { store, calls };
}

describe('local store', () => {
  it('reads states and used bytes from GET /api/models', async () => {
    const { store, calls } = setup(() => Response.json(LIST));
    expect(await store.state(REF)).toEqual({ kind: 'ready' });
    expect(await store.usedBytes()).toBe(6);
    expect(calls[0].url).toBe('/api/models');
    expect(new Headers(calls[0].init.headers).get(TOKEN_HEADER)).toBe('tok');
  });

  it('downloads through the API with the token, reporting progress across split events', async () => {
    const progress = [
      { type: 'progress', loaded: 0, total: 6 },
      { type: 'progress', loaded: 3, total: 6 },
      { type: 'progress', loaded: 6, total: 6 },
    ] as const;
    const { store, calls } = setup(() => sse([...progress, { type: 'done' }]));
    const changes: string[] = [];
    store.onChange((m) => changes.push(m));
    const seen: number[] = [];
    await store.download(REF, (p) => seen.push(p.loaded));
    expect(seen).toEqual([0, 3, 6]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/models/alpha/download?variant=0');
    expect(calls[0].init.method).toBe('POST');
    expect(new Headers(calls[0].init.headers).get(TOKEN_HEADER)).toBe('tok');
    expect(changes.length).toBeGreaterThanOrEqual(3);
  });

  it('two callers share one stream; one detaching does not stop it', async () => {
    let finish!: () => void;
    const gate = new Promise<void>((r) => (finish = r));
    const { store, calls } = setup(async () => {
      await gate;
      return sse([{ type: 'done' }]);
    });
    const leave = new AbortController();
    const a = store.download(REF, () => {}, leave.signal);
    const b = store.download(REF, () => {});
    leave.abort();
    await expect(a).rejects.toBeInstanceOf(Cancelled);
    finish();
    await b;
    expect(calls).toHaveLength(1);
  });

  it('maps failed, cancelled and cut streams', async () => {
    const failed = setup(() => sse([{ type: 'failed', reason: 'integrity', message: 'sha256 mismatch' }]));
    await expect(failed.store.download(REF, () => {})).rejects.toThrow(
      /Alpha: download failed \(integrity\)/,
    );
    const cancelled = setup(() => sse([{ type: 'cancelled' }]));
    await expect(cancelled.store.download(REF, () => {})).rejects.toBeInstanceOf(Cancelled);
    const cut = setup(() => sse([{ type: 'progress', loaded: 1, total: 6 }]));
    await expect(cut.store.download(REF, () => {})).rejects.toBeInstanceOf(ModelLoadFailed);
    const refused = setup(() => new Response('wrong or missing token', { status: 403 }));
    await expect(refused.store.download(REF, () => {})).rejects.toThrow(/HTTP 403/);
  });

  it('reads files from /models/ and says ModelNotInstalled on 404', async () => {
    const { store, calls } = setup((url) =>
      url === modelFilePath('alpha', FILE)
        ? new Response(new Uint8Array([1, 2, 3, 4, 5, 6]))
        : new Response('', { status: 404 }),
    );
    expect(await store.read(REF)).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6]));
    expect(calls[0].url).toBe('/models/alpha/r1/onnx/a.onnx');
    const missing = setup(() => new Response('', { status: 404 }));
    await expect(missing.store.read(REF)).rejects.toBeInstanceOf(ModelNotInstalled);
  });

  it('cancel and remove call the API', async () => {
    const { store, calls } = setup(() => new Response(null, { status: 204 }));
    store.cancel(REF);
    await store.remove('alpha');
    expect(calls.map((c) => [c.init.method, c.url])).toEqual([
      ['POST', '/api/models/alpha/cancel?variant=0'],
      ['DELETE', '/api/models/alpha'],
    ]);
    expect(() => store.cancel({ model: 'nope', variant: 0 })).toThrow(/unknown model/);
    await expect(store.remove('../x')).rejects.toThrow(/unknown model/);
  });
});
