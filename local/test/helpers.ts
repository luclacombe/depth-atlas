// Test kit: a catalogue of small files, a stub Hugging Face server (range requests, a dropped connection on demand)
// behind a fetch that records every URL asked for, temporary folders, raw HTTP requests (fetch cannot set `Host`)
// and captured CLI output.
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileUrl, type ModelEntry, type ModelFile } from '@/models/catalogue';
import type { Io } from '../src/main';

/** Deterministic bytes, different per seed. */
export const bytes = (n: number, seed: number) =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) & 255);

const file = (path: string, body: Uint8Array): ModelFile => ({
  repo: 'test/repo',
  revision: 'r1',
  path,
  bytes: body.length,
  sha256: createHash('sha256').update(body).digest('hex'),
});

// `alpha`: a 300 kB file that two variants share, and a small second one; `beta`: one small file.
export const BODY_A = bytes(300_000, 1);
export const BODY_B = bytes(1_000, 2);
export const BODY_C = bytes(2_000, 3);
export const A = file('onnx/a.onnx', BODY_A);
export const B = file('b.onnx', BODY_B);
export const C = file('c.onnx', BODY_C);
const entry = (id: string, files: ModelFile[]): ModelEntry => ({
  id,
  task: 'depth',
  label: id,
  summary: '',
  tier: 'web-default',
  licence: { spdx: 'MIT', url: '', attribution: '' },
  upstream: '',
  variants: files.map((f, i) => ({ backend: i ? 'wasm' : 'webgpu', dtype: 'fp32', file: f })),
  speed: [],
});
export const CATALOGUE = [entry('alpha', [A, A, B]), entry('beta', [C])];
export const CATALOGUE_URLS = new Set([A, B, C].map(fileUrl));

/** A stand-in for huggingface.co. `fetch` maps catalogue URLs onto it and records every URL it was asked for. */
export async function stubHuggingFace() {
  const bodies = new Map(
    [A, B, C].map((f, i) => [new URL(fileUrl(f)).pathname, [BODY_A, BODY_B, BODY_C][i]]),
  );
  const requests: { path: string; range?: string }[] = [];
  const fetched: string[] = [];
  let dropAfter: number | undefined;
  let stallAfter: number | undefined;
  let redirect: string | undefined;
  let status: number | undefined;
  let corrupt = false;

  const server: Server = createServer((req, res) => {
    requests.push({ path: req.url ?? '', range: req.headers.range });
    if (redirect) {
      const location = redirect;
      redirect = undefined;
      return void res.writeHead(302, { Location: location }).end();
    }
    const body = bodies.get(req.url ?? '');
    if (status || !body) return void res.writeHead(status ?? 404).end();
    const start = Number(/^bytes=(\d+)-$/.exec(req.headers.range ?? '')?.[1] ?? 0);
    const headers = { 'Content-Length': body.length - start };
    if (req.headers.range)
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${body.length - 1}/${body.length}` });
    else res.writeHead(200, headers);
    let rest = body.subarray(start);
    if (corrupt) rest = rest.map((b) => b ^ 1);
    if (stallAfter !== undefined) {
      // part of the file, then nothing: a slow connection, until the client gives up
      const n = stallAfter;
      stallAfter = undefined;
      return void res.write(rest.subarray(0, n));
    }
    if (dropAfter === undefined) return void res.end(rest);
    // write part of the file, then cut the connection (after a pause: a stream that errors drops the chunks its
    // reader has not taken yet, which would make the resume point vary between runs)
    const n = dropAfter;
    dropAfter = undefined;
    res.write(rest.subarray(0, n), () => setTimeout(() => res.socket?.destroy(), 100));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  const fetchStub: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    fetched.push(url);
    const u = new URL(url);
    if (u.protocol !== 'https:' || !(u.hostname === 'huggingface.co' || u.hostname.endsWith('.hf.co')))
      throw new TypeError(`fetch failed: ${url} is not Hugging Face`);
    return fetch(`http://127.0.0.1:${port}${u.pathname}`, init);
  };

  return {
    fetch: fetchStub,
    fetched,
    requests,
    /** The next response sends `n` bytes, then drops the connection. */
    dropAfter: (n: number) => void (dropAfter = n),
    /** The next response redirects there. */
    redirectTo: (location: string) => void (redirect = location),
    /** The next response sends `n` bytes, then stalls. */
    stallAfter: (n: number) => void (stallAfter = n),
    /** Every response gets this status (undefined: serve the files). */
    fail: (s: number | undefined) => void (status = s),
    /** Flip a bit in every byte served. */
    corrupt: (on: boolean) => void (corrupt = on),
    close: () => {
      server.closeAllConnections();
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** A fresh temporary folder; removed by `cleanup`. */
export async function tempDir(): Promise<{ dir: string; cleanup: () => Promise<void> }> {
  const dir = await mkdtemp(join(tmpdir(), 'depth-atlas-test-'));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** A stand-in for the VITE_LOCAL app build: index.html with the local CSP, a script and a nested asset. */
export async function fakeDist(dir: string): Promise<string> {
  const dist = join(dir, 'dist');
  await mkdir(join(dist, 'assets'), { recursive: true });
  await writeFile(
    join(dist, 'index.html'),
    `<!doctype html>\n<html>\n  <head>\n    <meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; connect-src 'self'; img-src 'self'" />\n  </head>\n  <body></body>\n</html>\n`,
  );
  await writeFile(join(dist, 'assets', 'app.js'), 'console.log(1);\n');
  await writeFile(join(dist, 'ort.wasm'), new Uint8Array([0, 97, 115, 109]));
  return dist;
}

export interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/** One HTTP request with exactly these headers (`Host` defaults to the right one) and the raw path as given. */
export function request(
  port: number,
  path: string,
  opts: { method?: string; headers?: Record<string, string> } = {},
): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        host: '127.0.0.1',
        port,
        path,
        method: opts.method ?? 'GET',
        headers: { host: `127.0.0.1:${port}`, ...opts.headers },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (body += c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

/** CLI I/O captured in strings. */
export function captureIo(env: Record<string, string | undefined>, extra: Partial<Io> = {}) {
  const out = { stdout: '', stderr: '' };
  const io: Io = {
    stdout: (s) => void (out.stdout += s),
    stderr: (s) => void (out.stderr += s),
    env,
    dist: '/nonexistent',
    ...extra,
  };
  return { io, out };
}
