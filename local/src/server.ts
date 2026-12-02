// `serve` (docs/spec/local.md §8): the app's VITE_LOCAL build, the model files on disk and a small API, on
// 127.0.0.1 only. The security rules, each small:
// - listen on 127.0.0.1, never 0.0.0.0, and refuse to run if the socket ends up anywhere else;
// - every request must carry `Host: 127.0.0.1:<port>` or `localhost:<port>` (blocks DNS rebinding, where a web page
//   makes its own domain resolve to 127.0.0.1);
// - no CORS headers ever, so other sites cannot read a response; calls that change state also need `Origin` equal to
//   this server's origin and the per-run token the server puts in the page it serves;
// - the API takes model ids, never paths or URLs; downloads go only to the catalogue's Hugging Face URLs (store.ts);
// - files come from dist/ and the models folder only: model files by catalogue lookup, dist/ files by a resolved
//   path checked to stay inside dist/ (symlinks included).
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { extname, join, sep } from 'node:path';
import { Cancelled } from '@/core/signals-api';
import type { ModelEntry, ModelFile } from '@/models/catalogue';
import { TOKEN_HEADER, TOKEN_META, modelFilePath, type DownloadEvent } from '@/models/local-store';
import { Busy, DownloadFailed, type DiskStore } from './store';

export const HOST = '127.0.0.1';

/** Model ids are lower-case words joined by '-'. Anything else (a path, a URL) is refused before any lookup. */
const MODEL_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** The VITE_LOCAL build's CSP lets the page connect to this server only (app/vite.config.ts). */
const LOCAL_BUILD = /connect-src 'self';/;

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm', // needed for streaming compilation
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

export interface ServerOptions {
  /** 0 picks a free port (tests). */
  port: number;
  /** The app built with VITE_LOCAL=1. */
  dist: string;
  store: DiskStore;
  /** Tests pass a known one; otherwise random per run. */
  token?: string;
  log?: (line: string) => void;
}

export interface LocalServer {
  url: string;
  port: number;
  token: string;
  close(): Promise<void>;
  /** Settles when the server has stopped. */
  closed: Promise<void>;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function send(res: ServerResponse, status: number, body = '', type = 'text/plain; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

/** Constant-time comparison (of bytes: a header can hold characters that take two). */
function sameToken(given: string, token: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function startServer(opts: ServerOptions): Promise<LocalServer> {
  const { store } = opts;
  const log = opts.log ?? (() => {});
  const dist = await realpath(opts.dist).catch(() => {
    throw new Error(`no app build at ${opts.dist}`);
  });
  const html = await readFile(join(dist, 'index.html'), 'utf8').catch(() => {
    throw new Error(`no index.html in ${dist}`);
  });
  if (!LOCAL_BUILD.test(html))
    throw new Error(`${dist} is not the local build of the app (build it with VITE_LOCAL=1)`);
  const token = opts.token ?? randomBytes(32).toString('base64url');
  const page = html.replace('<head>', `<head>\n    <meta name="${TOKEN_META}" content="${token}" />`);
  if (page === html) throw new Error(`no <head> in ${dist}/index.html for the token`);

  // Model files are served by lookup of the URLs the catalogue names, never by turning a URL into a path.
  const modelFiles = new Map<string, { file: ModelFile; path: string }>();
  for (const m of store.catalogue)
    for (const v of m.variants)
      modelFiles.set(modelFilePath(m.id, v.file), { file: v.file, path: store.pathOf(m, v.file) });

  let port = 0;

  function checkStateChange(req: IncomingMessage, host: string) {
    if (req.headers.origin !== `http://${host}`) throw new HttpError(403, 'wrong or missing Origin');
    const given = req.headers[TOKEN_HEADER.toLowerCase()];
    if (typeof given !== 'string' || !sameToken(given, token))
      throw new HttpError(403, 'wrong or missing token');
  }

  /** The catalogue entry a path segment names: 400 unless it looks like a model id, 404 if no model has it. */
  function modelFromSegment(segment: string): ModelEntry {
    let id: string;
    try {
      id = decodeURIComponent(segment);
    } catch {
      throw new HttpError(400, 'expected a model id');
    }
    if (!MODEL_ID.test(id)) throw new HttpError(400, 'expected a model id, not a path or URL');
    const model = store.entry(id);
    if (!model) throw new HttpError(404, `unknown model ${id}`);
    return model;
  }

  function variantOf(model: ModelEntry, url: URL): number {
    const v = url.searchParams.get('variant') ?? '';
    if (!/^\d{1,3}$/.test(v) || Number(v) >= model.variants.length)
      throw new HttpError(400, `variant must be 0..${model.variants.length - 1}`);
    return Number(v);
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL, host: string) {
    const changes = req.method !== 'GET' && req.method !== 'HEAD';
    if (changes) checkStateChange(req, host);
    // /api/models, /api/models/:id, /api/models/:id/(download|cancel); a slash inside the id makes it a path (400)
    const rest = url.pathname.split('/').slice(3); // ['', 'api', 'models', ...]
    if (url.pathname.split('/')[2] !== 'models') throw new HttpError(404, 'not found');
    if (rest.length === 0 || (rest.length === 1 && rest[0] === '')) {
      if (req.method !== 'GET') throw new HttpError(405, 'GET only');
      return send(res, 200, JSON.stringify(await store.list()), 'application/json');
    }
    const verb = rest.length > 1 && ['download', 'cancel'].includes(rest.at(-1)!) ? rest.at(-1) : undefined;
    const model = modelFromSegment((verb ? rest.slice(0, -1) : rest).join('/'));

    if (!verb) {
      if (req.method !== 'DELETE') throw new HttpError(405, 'DELETE only');
      await store.remove(model).catch((e: unknown) => {
        throw e instanceof Busy ? new HttpError(409, e.message) : e;
      });
      log(`removed ${model.id}`);
      return send(res, 204);
    }
    if (req.method !== 'POST') throw new HttpError(405, 'POST only');
    const ref = { model: model.id, variant: variantOf(model, url) };
    if (verb === 'cancel') {
      store.cancel(ref);
      return send(res, 204);
    }

    // download: progress as server-sent events. A closed connection only detaches this caller: the download goes
    // on, so it survives the tab that started it, and a later request joins it.
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' });
    const event = (e: DownloadEvent) => {
      if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    const detach = new AbortController();
    res.on('close', () => detach.abort());
    const label = `${ref.model}#${ref.variant}`;
    log(`download ${label}`);
    try {
      await store.download(ref, (p) => event({ type: 'progress', ...p }), detach.signal);
      event({ type: 'done' });
      log(`download ${label}: done`);
    } catch (e) {
      if (detach.signal.aborted) return; // this caller left
      if (e instanceof Cancelled) event({ type: 'cancelled' });
      else
        event({
          type: 'failed',
          reason: e instanceof DownloadFailed ? e.reason : 'network',
          message: e instanceof DownloadFailed ? e.message : 'download failed',
        });
      log(`download ${label}: ${e instanceof Cancelled ? 'cancelled' : String(e)}`);
    }
    res.end();
  }

  function serveFile(res: ServerResponse, path: string, head: boolean, type: string, bytes: number) {
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': bytes });
    if (head) return res.end();
    createReadStream(path)
      .on('error', () => res.destroy())
      .pipe(res);
  }

  async function serveModel(res: ServerResponse, url: URL, head: boolean) {
    const hit = modelFiles.get(url.pathname); // the raw path: an encoded variant of a catalogue URL is not one
    const bytes = hit && (await stat(hit.path).catch(() => undefined));
    if (!hit || !bytes?.isFile() || bytes.size !== hit.file.bytes) throw new HttpError(404, 'not installed');
    // the store wrote this path; resolving it guards against a symlink planted in the models folder
    const real = await realpath(hit.path);
    if (!real.startsWith((await realpath(store.root)) + sep)) throw new HttpError(404, 'not found');
    return serveFile(res, real, head, 'application/octet-stream', hit.file.bytes);
  }

  async function serveDist(res: ServerResponse, url: URL, head: boolean) {
    if (url.pathname === '/' || url.pathname === '/index.html') {
      res.setHeader('Cache-Control', 'no-store'); // the token is new every run
      return head
        ? res.writeHead(200, { 'Content-Type': MIME['.html'] }).end()
        : send(res, 200, page, MIME['.html']);
    }
    let rel: string;
    try {
      rel = decodeURIComponent(url.pathname);
    } catch {
      throw new HttpError(404, 'not found');
    }
    if (rel.includes('\0')) throw new HttpError(404, 'not found');
    const real = await realpath(join(dist, rel)).catch(() => undefined);
    if (!real?.startsWith(dist + sep)) throw new HttpError(404, 'not found');
    const s = await stat(real);
    if (!s.isFile()) throw new HttpError(404, 'not found');
    return serveFile(res, real, head, MIME[extname(real)] ?? 'application/octet-stream', s.size);
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    // On every response, errors included. Never any Access-Control-* header.
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY'); // no other page may frame the UI (clickjacking a delete)
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    const host = req.headers.host ?? '';
    if (host !== `${HOST}:${port}` && host !== `localhost:${port}`) throw new HttpError(403, 'wrong Host');
    // only a path ('/x'): '//x' and 'http://x/' would be read as another host's URL
    const target = req.url ?? '';
    if (!target.startsWith('/') || target.startsWith('//')) throw new HttpError(400, 'bad request target');
    let url: URL;
    try {
      url = new URL(`http://${host}${target}`);
    } catch {
      throw new HttpError(400, 'bad URL');
    }
    if (url.pathname.startsWith('/api/')) return api(req, res, url, host);
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'GET only');
    const head = req.method === 'HEAD';
    if (url.pathname.startsWith('/models/')) return serveModel(res, url, head);
    return serveDist(res, url, head);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) log(`error: ${String(e)}`);
      if (res.headersSent) res.destroy();
      else send(res, status, e instanceof HttpError ? e.message : 'internal error');
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port, HOST, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (typeof address !== 'object' || address?.address !== HOST) {
    server.close();
    throw new Error(`refusing to serve: bound to ${JSON.stringify(address)}, not ${HOST}`);
  }
  port = address.port;
  const closed = new Promise<void>((resolve) => server.once('close', resolve));
  return {
    url: `http://${HOST}:${port}/`,
    port,
    token,
    closed,
    close: () => {
      server.closeAllConnections(); // open download streams would otherwise hold it open
      return new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
