// Drives the spike page in Chrome (Playwright) over a matrix of model/backend/dtype/size configs.
// Each config gets a fresh browser context (empty cache = true cold download), then a second page
// in the same context measures the cached load. Logs every request (host, status, bytes) and
// samples the memory of Chrome's GPU and renderer processes.
//
// usage: node scripts/run.mjs <baseUrl> <matrix> <out.json>     matrix: full | quick | csp | coi
import { chromium } from 'playwright';
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { promisify } from 'node:util';
const exec = promisify(execFile);

const [base = 'http://localhost:5199/', matrixName = 'quick', outPath = 'results/quick.json'] = process.argv.slice(2);
const IMAGES = ['plain-lindgren.jpg', 'outdoor-fishmonger.jpg', 'glasses-hammock.jpg'];

const D = (device, dtype, sizes, extra = {}) => ({ kind: 'depth', device, dtype, sizes, images: IMAGES, warmRuns: 3, exportTag: 'x', ...extra });
const M = (device, dtype, extra = {}) => ({ kind: 'mask', device, dtype, sizes: [512], images: IMAGES, warmRuns: 3, exportTag: 'x', ...extra });
const MATRICES = {
  quick: [D('webgpu', 'fp32', [518], { images: IMAGES.slice(0, 1), warmRuns: 1 })],
  full: [
    D('wasm', 'fp32', [518, 1036], { exportCrop: true }),
    D('wasm', 'q8', [518, 1036]),
    D('webgpu', 'fp32', [518, 1036]),
    D('webgpu', 'fp16', [518, 1036]),
    M('wasm', 'fp32', { exportCrop: true }),
    M('wasm', 'q8'),
    M('webgpu', 'fp32'),
    M('webgpu', 'fp16'),
  ],
  // WebGPU with preferredLayout NCHW (fix for MODNet), and its cost on DA-V2
  nchw: [
    M('webgpu', 'fp32', { layout: 'NCHW' }),
    M('webgpu', 'fp16', { layout: 'NCHW' }),
    D('webgpu', 'fp16', [518, 1036], { layout: 'NCHW' }),
    D('webgpu', 'fp32', [518], { layout: 'NCHW' }),
  ],
  // fp16 weights on the WASM backend (does it run, how fast, how close to fp32)
  wasmfp16: [
    D('wasm', 'fp16', [518]),
    M('wasm', 'fp16'),
  ],
  // memory per size: 518 only, one model per context, no exports (the full matrix mixes 518 and 1036 peaks)
  mem: [
    D('webgpu', 'fp32', [518], { images: IMAGES.slice(0, 1), exportTag: undefined }),
    D('webgpu', 'fp16', [518], { images: IMAGES.slice(0, 1), exportTag: undefined }),
    D('wasm', 'fp16', [518], { images: IMAGES.slice(0, 1), exportTag: undefined }),
    M('webgpu', 'fp16', { layout: 'NCHW', images: IMAGES.slice(0, 1), exportTag: undefined }),
    M('wasm', 'fp16', { images: IMAGES.slice(0, 1), exportTag: undefined }),
  ],
  // production build + CSP meta: no exports needed, only "does it run and what does it fetch"
  csp: [
    D('webgpu', 'fp16', [518], { images: IMAGES.slice(0, 1), warmRuns: 1, exportTag: undefined }),
    D('wasm', 'q8', [518], { images: IMAGES.slice(0, 1), warmRuns: 1, exportTag: undefined }),
    M('webgpu', 'fp16', { layout: 'NCHW', images: IMAGES.slice(0, 1), warmRuns: 1, exportTag: undefined }),
  ],
  // cross-origin isolated server (COI=1): multi-threaded WASM, timings only
  coifp16: [
    D('wasm', 'fp16', [518], { images: IMAGES.slice(0, 1), exportTag: undefined }),
    M('wasm', 'fp16', { images: IMAGES.slice(0, 1), exportTag: undefined }),
  ],
  coi: [
    D('wasm', 'q8', [518, 1036], { images: IMAGES.slice(0, 1), exportTag: undefined }),
    D('wasm', 'fp32', [518], { images: IMAGES.slice(0, 1), exportTag: undefined }),
    M('wasm', 'q8', { images: IMAGES.slice(0, 1), exportTag: undefined }),
  ],
};

// ---- memory sampling (macOS): RSS of every Chrome process + phys_footprint of GPU/renderer ----
async function procTree(rootPid) {
  const { stdout } = await exec('ps', ['-ax', '-o', 'pid=,ppid=,rss=,command=']);
  const rows = stdout.trim().split('\n').map((l) => {
    const m = l.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    return m && { pid: +m[1], ppid: +m[2], rssKB: +m[3], cmd: m[4] };
  }).filter(Boolean);
  const keep = new Set([rootPid]);
  for (let changed = true; changed;) {
    changed = false;
    for (const r of rows) if (!keep.has(r.pid) && keep.has(r.ppid)) { keep.add(r.pid); changed = true; }
  }
  return rows.filter((r) => keep.has(r.pid)).map((r) => ({
    ...r, type: (r.cmd.match(/--type=([a-z-]+)/) ?? [, 'browser'])[1],
  }));
}
async function footprintMB(pid) {
  try {
    const { stdout } = await exec('footprint', ['-p', String(pid)], { timeout: 5000 });
    const m = stdout.match(/Footprint:\s+([\d.]+)\s+(KB|MB|GB)/);
    if (!m) return undefined;
    return +m[1] * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2]];
  } catch { return undefined; }
}
function startSampler(rootPid) {
  const peak = { totalRssMB: 0, gpuRssMB: 0, rendererRssMB: 0, gpuFootprintMB: 0, rendererFootprintMB: 0 };
  let stop = false, busy = false;
  const tick = async () => {
    if (busy || stop) return; busy = true;
    try {
      const procs = await procTree(rootPid);
      const sum = (f) => procs.filter(f).reduce((a, p) => a + p.rssKB, 0) / 1024;
      peak.totalRssMB = Math.max(peak.totalRssMB, sum(() => true));
      peak.gpuRssMB = Math.max(peak.gpuRssMB, sum((p) => p.type === 'gpu-process'));
      peak.rendererRssMB = Math.max(peak.rendererRssMB, sum((p) => p.type === 'renderer'));
      const gpu = procs.find((p) => p.type === 'gpu-process');
      const rends = procs.filter((p) => p.type === 'renderer');
      if (gpu) peak.gpuFootprintMB = Math.max(peak.gpuFootprintMB, (await footprintMB(gpu.pid)) ?? 0);
      let rf = 0; for (const r of rends) rf += (await footprintMB(r.pid)) ?? 0;
      peak.rendererFootprintMB = Math.max(peak.rendererFootprintMB, rf);
    } catch { /* process gone */ }
    busy = false;
  };
  const iv = setInterval(tick, 300);
  return { peak, stop: () => { stop = true; clearInterval(iv); for (const k in peak) peak[k] = Math.round(peak[k]); return peak; } };
}

// ---- main ----
const server = await chromium.launchServer({
  channel: 'chrome', headless: true,
  args: ['--enable-unsafe-webgpu', '--enable-features=WebGPUDeveloperFeatures', '--enable-precise-memory-info'],
});
const rootPid = server.process().pid;
const browser = await chromium.connect(server.wsEndpoint());
const results = { base, matrix: matrixName, chrome: browser.version(), startedAt: new Date().toISOString(), runs: [] };

for (const cfg of MATRICES[matrixName]) {
  const label = `${cfg.kind} ${cfg.device}${cfg.layout ? '-' + cfg.layout : ''} ${cfg.dtype} ${cfg.sizes.join('/')}`;
  console.log('==', label);
  const ctx = await browser.newContext();
  const requests = [];
  ctx.on('requestfinished', async (req) => {
    const s = await req.sizes().catch(() => ({}));
    const resp = await req.response().catch(() => null);
    requests.push({ url: req.url(), host: new URL(req.url()).host, status: resp?.status(), type: req.resourceType(), bodyBytes: s.responseBodySize, headerBytes: s.responseHeadersSize });
  });
  ctx.on('requestfailed', (req) => requests.push({ url: req.url(), host: new URL(req.url()).host, failed: req.failure()?.errorText }));
  const consoleErrors = [];
  const sampler = startSampler(rootPid);
  const run = { label, cfg };
  try {
    const page = await ctx.newPage();
    page.setDefaultTimeout(0);
    page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push(`${m.type()}: ${m.text()}`.slice(0, 300)); });
    page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`.slice(0, 300)));
    await page.goto(base);
    await page.waitForFunction(() => window.spike);
    const t0 = Date.now();
    run.cold = await page.evaluate((c) => window.spike.run(c), { ...cfg, clearCache: true });
    run.coldWallMs = Date.now() - t0;
    run.memoryPeak = sampler.stop();
    await page.close();
    // cached load: new page, same context (Cache API persists), no exports
    const page2 = await ctx.newPage();
    page2.setDefaultTimeout(0);
    await page2.goto(base);
    await page2.waitForFunction(() => window.spike);
    run.cached = await page2.evaluate((c) => window.spike.run(c), { ...cfg, sizes: cfg.sizes.slice(0, 1), images: cfg.images.slice(0, 1), warmRuns: 1, exportTag: undefined, exportCrop: false });
    await page2.close();
  } catch (e) {
    run.error = String(e?.stack ?? e).slice(0, 1000);
    run.memoryPeak ??= sampler.stop();
  }
  run.requests = requests;
  run.consoleErrors = consoleErrors;
  results.runs.push(run);
  const t = (run.cold?.timings ?? []).map((x) => `${x.size}: first ${x.firstMs} warm ${x.warmMedianMs}${x.error ? ' ERROR ' + x.error.slice(0, 120) : ''}`);
  console.log(`   load ${run.cold?.loadMs} ms, cached load ${run.cached?.loadMs} ms; ${t.join(' | ')}; mem ${JSON.stringify(run.memoryPeak)}${run.error ? ' RUN ERROR ' + run.error.slice(0, 200) : ''}`);
  await ctx.close();
  mkdirSync(dirname(outPath), { recursive: true });
  writeFileSync(outPath, JSON.stringify(results, null, 2));
}
await browser.close();
await server.close();
console.log('wrote', outPath);
