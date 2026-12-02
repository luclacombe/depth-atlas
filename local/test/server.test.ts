// The local server's rules (docs/spec/local.md §8 and §12), each over real HTTP on 127.0.0.1.
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { connect, type Socket } from 'node:net';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ModelState } from '@/core/models';
import { Cancelled, ModelNotInstalled } from '@/core/signals-api';
import { TOKEN_HEADER, createLocalStore, type ModelsDoc } from '@/models/local-store';
import { startServer, type LocalServer } from '../src/server';
import { createDiskStore } from '../src/store';
import {
  BODY_A,
  BODY_C,
  CATALOGUE,
  CATALOGUE_URLS,
  fakeDist,
  request,
  stubHuggingFace,
  tempDir,
  type Reply,
} from './helpers';

const TOKEN = 'test-token-0123456789';

let hf: Awaited<ReturnType<typeof stubHuggingFace>>;
let tmp: Awaited<ReturnType<typeof tempDir>>;
let server: LocalServer;
let origin: string;
const replies: Reply[] = []; // every reply, for the CORS check

async function call(path: string, opts: Parameters<typeof request>[2] = {}) {
  const r = await request(server.port, path, opts);
  replies.push(r);
  return r;
}
/** A state-changing call as the app makes it: right Origin and token unless overridden. */
const change = (path: string, method = 'POST', headers: Record<string, string> = {}) =>
  call(path, { method, headers: { origin, [TOKEN_HEADER]: TOKEN, ...headers } });

beforeAll(async () => {
  hf = await stubHuggingFace();
  tmp = await tempDir();
  const dist = await fakeDist(tmp.dir);
  await writeFile(join(tmp.dir, 'secret.txt'), 'outside dist');
  await symlink(join(tmp.dir, 'secret.txt'), join(dist, 'link.txt'));
  const store = createDiskStore({ root: join(tmp.dir, 'models'), fetch: hf.fetch, catalogue: CATALOGUE });
  server = await startServer({ port: 0, dist, store, token: TOKEN });
  origin = `http://127.0.0.1:${server.port}`;
});
afterAll(async () => {
  await server.close();
  await hf.close();
  await tmp.cleanup();
});

describe('listening', () => {
  it('binds 127.0.0.1 only', () => {
    expect(server.url).toBe(`http://127.0.0.1:${server.port}/`);
  });

  it('serves the app with the per-run token in the page', async () => {
    const r = await call('/');
    expect(r.status).toBe(200);
    expect(r.body).toContain(`<meta name="depth-atlas-token" content="${TOKEN}" />`);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect((await call('/assets/app.js')).headers['content-type']).toMatch(/^text\/javascript/);
    expect((await call('/ort.wasm')).headers['content-type']).toBe('application/wasm');
  });

  it('refuses a build that is not the VITE_LOCAL one', async () => {
    const other = join(tmp.dir, 'hosted');
    await mkdir(other);
    await writeFile(
      join(other, 'index.html'),
      `<head><meta content="connect-src 'self' https://huggingface.co" />`,
    );
    const store = createDiskStore({ root: join(tmp.dir, 'models'), catalogue: CATALOGUE });
    await expect(startServer({ port: 0, dist: other, store })).rejects.toThrow(/VITE_LOCAL/);
  });

  it('picks a random token per run', async () => {
    const store = createDiskStore({ root: join(tmp.dir, 'models'), catalogue: CATALOGUE });
    const a = await startServer({ port: 0, dist: join(tmp.dir, 'dist'), store });
    const b = await startServer({ port: 0, dist: join(tmp.dir, 'dist'), store });
    expect(a.token).toMatch(/^[\w-]{43}$/);
    expect(a.token).not.toBe(b.token);
    await Promise.all([a.close(), b.close()]);
  });
});

describe('Host header', () => {
  it.each(['evil.example', `evil.example:${0}`, '127.0.0.1', 'localhost:1', '[::1]'])(
    '%j gets 403',
    async (host) => {
      const h = host.endsWith(':0') ? host.replace(':0', `:${server.port}`) : host;
      expect((await call('/', { headers: { host: h } })).status).toBe(403);
      expect((await call('/api/models', { headers: { host: h } })).status).toBe(403);
    },
  );

  it('a request without Host gets 403', async () => {
    // HTTP/1.0 may leave it out (Node itself answers 400 to an HTTP/1.1 request without one)
    const raw = await new Promise<string>((resolve, reject) => {
      let got = '';
      connect(server.port, '127.0.0.1', function (this: Socket) {
        this.end('GET / HTTP/1.0\r\n\r\n');
      })
        .on('data', (d) => (got += d))
        .on('end', () => resolve(got))
        .on('error', reject);
    });
    expect(raw).toMatch(/^HTTP\/1\.1 403 /);
  });

  it('localhost:<port> and 127.0.0.1:<port> are accepted', async () => {
    expect((await call('/', { headers: { host: `localhost:${server.port}` } })).status).toBe(200);
    expect((await call('/', { headers: { host: `127.0.0.1:${server.port}` } })).status).toBe(200);
  });
});

describe('state-changing calls', () => {
  const path = '/api/models/beta/cancel?variant=0';
  it('need the right Origin', async () => {
    expect((await call(path, { method: 'POST', headers: { [TOKEN_HEADER]: TOKEN } })).status).toBe(403);
    expect((await change(path, 'POST', { origin: 'http://evil.example' })).status).toBe(403);
    expect((await change(path, 'POST', { origin: `http://localhost:${server.port}` })).status).toBe(403); // not this Host
    expect((await change(path, 'POST', { origin: 'null' })).status).toBe(403);
  });

  it('need the token', async () => {
    expect((await call(path, { method: 'POST', headers: { origin } })).status).toBe(403);
    expect((await change(path, 'POST', { [TOKEN_HEADER]: 'wrong' })).status).toBe(403);
    expect((await change(path, 'POST', { [TOKEN_HEADER]: `${TOKEN}x` })).status).toBe(403);
    expect((await change('/api/models/beta', 'DELETE', { [TOKEN_HEADER]: '' })).status).toBe(403);
    expect((await change('/api/models/beta/download?variant=0', 'POST', { [TOKEN_HEADER]: '' })).status).toBe(
      403,
    );
  });

  it('a token of the right length in other characters gets 403, not an error', async () => {
    expect((await change(path, 'POST', { [TOKEN_HEADER]: '\u00e9'.repeat(TOKEN.length) })).status).toBe(403);
  });

  it('pass with both', async () => {
    expect((await change(path)).status).toBe(204);
  });
});

describe('model ids', () => {
  it.each([
    '/api/models/..%2F..%2Fetc/download?variant=0',
    '/api/models/https%3A%2F%2Fevil.example%2Fx.onnx/download?variant=0',
    '/api/models/alpha%2Fr1/download?variant=0',
    '/api/models/alpha/r1/download?variant=0',
    '/api/models/%2Ftmp%2Fx/download?variant=0',
    '/api/models/Alpha/download?variant=0',
    '/api/models/%E0%A4%A/download?variant=0',
  ])('a path or URL instead of an id gets 400: %s', async (path) => {
    expect((await change(path)).status).toBe(400);
  });

  it('a path or URL in DELETE gets 400', async () => {
    expect((await change('/api/models/..%2Fsecret.txt', 'DELETE')).status).toBe(400);
    expect((await change('/api/models/https%3A%2F%2Fevil.example', 'DELETE')).status).toBe(400);
  });

  it('a bad variant gets 400, an unknown id 404', async () => {
    expect((await change('/api/models/alpha/download?variant=3')).status).toBe(400);
    expect((await change('/api/models/alpha/download?variant=-1')).status).toBe(400);
    expect((await change('/api/models/alpha/download?variant=..%2F')).status).toBe(400);
    expect((await change('/api/models/alpha/download')).status).toBe(400);
    expect((await change('/api/models/gamma/download?variant=0')).status).toBe(404);
  });

  it('never fetched anything but catalogue URLs', () => {
    expect(hf.fetched.every((u) => CATALOGUE_URLS.has(u))).toBe(true);
  });
});

describe('files', () => {
  it.each([
    '/../secret.txt',
    '/%2e%2e/secret.txt',
    '/..%2fsecret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/assets/%2e%2e%2f%2e%2e%2fsecret.txt',
    '/link.txt',
    '/%00',
    '/models/alpha/r1/..%2f..%2f..%2fsecret.txt',
    '/models/alpha/r1/../../../secret.txt',
    '/models/alpha/r1/onnx%2Fa.onnx',
    '/models/../secret.txt',
    '/assets',
    '/missing.js',
  ])('%s outside dist/ or the models folder gets 404', async (path) => {
    const r = await call(path);
    expect(r.status).toBe(404);
    expect(r.body).not.toContain('outside dist');
  });

  it('a request target that is not a path gets 400', async () => {
    expect((await call('//index.html')).status).toBe(400);
    expect((await call('//evil.example/api/models')).status).toBe(400);
    expect((await call('http://evil.example/api/models')).status).toBe(400);
  });

  it('other methods get 405', async () => {
    expect((await change('/', 'POST')).status).toBe(405);
    expect((await change('/api/models', 'POST')).status).toBe(405);
  });
});

describe('API', () => {
  async function events(path: string) {
    const r = await change(path);
    expect(r.headers['content-type']).toBe('text/event-stream');
    return r.body
      .split('\n\n')
      .filter(Boolean)
      .map((b) => JSON.parse(b.replace(/^data: /, '')) as { type: string });
  }

  it('downloads with progress as server-sent events, then serves the file', async () => {
    expect((await call('/models/alpha/r1/onnx/a.onnx')).status).toBe(404); // not installed
    const evs = await events('/api/models/alpha/download?variant=0');
    expect(evs.at(-1)).toEqual({ type: 'done' });
    expect(evs.filter((e) => e.type === 'progress').at(-1)).toEqual({
      type: 'progress',
      loaded: BODY_A.length,
      total: BODY_A.length,
    });
    const file = await call('/models/alpha/r1/onnx/a.onnx');
    expect(file.status).toBe(200);
    expect(Number(file.headers['content-length'])).toBe(BODY_A.length);
    const list = JSON.parse((await call('/api/models')).body) as ModelsDoc;
    expect(list.models[0].variants.map((v) => v.state.kind)).toEqual(['ready', 'ready', 'absent']);
    expect(hf.fetched.every((u) => CATALOGUE_URLS.has(u))).toBe(true);
  });

  it('reports a failed download in the stream', async () => {
    hf.corrupt(true);
    const evs = await events('/api/models/beta/download?variant=0');
    hf.corrupt(false);
    expect(evs.at(-1)).toMatchObject({ type: 'failed', reason: 'integrity' });
    const list = JSON.parse((await call('/api/models')).body) as ModelsDoc;
    expect(list.models[1].variants[0].state).toEqual({ kind: 'failed', reason: 'integrity' });
    await change('/api/models/beta', 'DELETE'); // clears the failure
  });

  it('DELETE removes the model', async () => {
    expect((await change('/api/models/alpha', 'DELETE')).status).toBe(204);
    expect((await call('/models/alpha/r1/onnx/a.onnx')).status).toBe(404);
  });

  it('no response carries a CORS header, even to a CORS request or a preflight', async () => {
    await call('/api/models', { headers: { origin: 'http://evil.example' } });
    await call('/api/models/alpha', {
      method: 'OPTIONS',
      headers: { origin: 'http://evil.example', 'access-control-request-method': 'DELETE' },
    });
    expect(replies.length).toBeGreaterThan(50);
    for (const r of replies)
      expect(Object.keys(r.headers).filter((h) => h.startsWith('access-control-'))).toEqual([]);
  });
});

describe('the app store (app/src/models/local-store.ts) against this server', () => {
  // Node's fetch, plus the Origin header a browser adds to POST and DELETE
  const pageFetch: typeof fetch = (input, init = {}) =>
    fetch(input, { ...init, headers: { ...(init.headers as Record<string, string>), origin } });
  const store = () =>
    createLocalStore({ fetch: pageFetch, token: TOKEN, base: origin, catalogue: CATALOGUE });

  it('downloads, reads, follows states and removes through the API', async () => {
    const s = store();
    const ref = { model: 'beta', variant: 0 };
    const changes: string[] = [];
    s.onChange((m) => changes.push(m));
    expect(await s.state(ref)).toEqual<ModelState>({ kind: 'absent' });
    await expect(s.read(ref)).rejects.toBeInstanceOf(ModelNotInstalled);
    const progress: number[] = [];
    await s.download(ref, (p) => progress.push(p.loaded));
    expect(progress.at(-1)).toBe(BODY_C.length);
    expect(await s.state(ref)).toEqual({ kind: 'ready' });
    expect(await s.read(ref)).toEqual(BODY_C);
    expect(await s.usedBytes()).toBe(BODY_C.length);
    expect(changes).toContain('beta');
    await s.remove('beta');
    expect(await s.state(ref)).toEqual({ kind: 'absent' });
  });

  it('cancel stops the download on the server', async () => {
    const s = store();
    const ref = { model: 'alpha', variant: 0 };
    hf.stallAfter(1_000);
    const p = s.download(ref, ({ loaded }) => loaded > 0 && s.cancel(ref));
    await expect(p).rejects.toBeInstanceOf(Cancelled);
    expect(await s.state(ref)).toEqual({ kind: 'absent' });
  });

  it('a detached caller leaves the download running on the server', async () => {
    const s = store();
    const ref = { model: 'alpha', variant: 2 };
    const leave = new AbortController();
    await expect(s.download(ref, () => leave.abort(), leave.signal)).rejects.toBeInstanceOf(Cancelled);
    await s.download(ref, () => {}); // joins or finds it done
    expect(await s.state(ref)).toEqual({ kind: 'ready' });
  });

  it('without the token, downloads fail', async () => {
    const s = createLocalStore({ fetch: pageFetch, token: 'nope', base: origin, catalogue: CATALOGUE });
    await expect(s.download({ model: 'beta', variant: 0 }, () => {})).rejects.toThrow(/HTTP 403/);
  });
});
