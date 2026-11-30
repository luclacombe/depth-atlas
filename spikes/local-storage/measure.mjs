// Drives index.html in installed Chrome and in Playwright's WebKit, each with a fresh on-disk profile (not an
// incognito context, whose quota is memory based). Run from app/ so Playwright resolves from app/node_modules:
//   cd app && node ../spikes/local-storage/measure.mjs [chrome|webkit]
import { createServer } from 'node:http';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

// PW_ROOT: another folder whose node_modules has Playwright (default: the current folder).
const { chromium, webkit } = createRequire(join(process.env.PW_ROOT ?? process.cwd(), 'x.js'))('playwright');
const PORT = 5390;
const html = readFileSync(new URL('./index.html', import.meta.url));
const server = createServer((_, res) => res.writeHead(200, { 'content-type': 'text/html' }).end(html));
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
const URL_ = `http://localhost:${PORT}/`;

async function open(name, dir) {
  const opts = { headless: !process.env.HEADED };
  const ctx =
    name === 'chrome'
      ? await chromium.launchPersistentContext(dir, { ...opts, channel: 'chrome' })
      : await webkit.launchPersistentContext(dir, opts);
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  await page.goto(URL_);
  return { ctx, page, call: (fn, ...a) => page.evaluate(([f, a]) => window.S[f](...a), [fn, a]) };
}

async function measure(name) {
  const dir = mkdtempSync(join(tmpdir(), `storage-spike-${name}-`));
  const log = (step, v) => console.log(JSON.stringify({ browser: name, step, ...v }));
  try {
    let { ctx, page, call } = await open(name, dir);
    log('version', { version: ctx.browser()?.version() ?? 'persistent', ua: await page.evaluate(() => navigator.userAgent) });
    log('empty', await call('estimate'));
    log('persist', await call('persist'));
    for (const mb of [100, 500, 1536]) {
      log(`cache ${mb} MiB`, await call('writeCache', `fake/model-${mb}`, mb));
      log(`after cache ${mb}`, await call('estimate'));
    }
    log('opfs 500 MiB', await call('writeOpfs', 'model-500.onnx', 500));
    log('after opfs 500', await call('estimate'));
    log('list', await call('list'));
    log('delete cache 500', await call('deleteCache', 'fake/model-500'));
    log('after delete', await call('estimate'));
    await ctx.close();
    ({ ctx, page, call } = await open(name, dir));
    log('after restart', await call('estimate'));
    log('list after restart', await call('list'));
    log('clear', await call('clearAll'));
    log('after clear', await call('estimate'));
    await new Promise((r) => setTimeout(r, 3000));
    log('after clear +3 s', await call('estimate'));
    await page.reload();
    log('after clear + reload', await call('estimate'));
    await ctx.close();
  } catch (e) {
    log('error', { error: String(e) });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const b of process.argv[2] ? [process.argv[2]] : ['chrome', 'webkit']) await measure(b);
server.close();
