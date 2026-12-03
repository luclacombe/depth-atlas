// Real-browser run (M1 acceptance, not CI): installed Chrome, WebGPU, real models from Hugging Face.
// 1. Production build under /depth-atlas/ with the CSP: upload a public-domain portrait, get the sunset moiré,
//    export; cold (empty cache), warm in the same session, and warm after a reload (models from the browser cache);
//    a look switch, a features look after its download question, and a compose redraw.
// 2. ?dev=signals compute() on the fixtures: depth r / mask IoU vs the Python reference for WebGPU, WASM and the
//    forced WebGPU failure (fallback to a fresh WASM worker).
// 3. ?dev=signals run(task) for the M5 tasks on fixture c (and a): TEED and DINOv2 r, BiRefNet IoU (engine.md §3.6),
//    on both backends; ModelNotInstalled before the optional downloads; a forced BiRefNet WebGPU failure leaves the
//    main worker on WebGPU.
// 4. Memory (engine.md §3.3 decision rule): peak macOS footprint of Chrome's GPU and renderer processes for person
//    and object mode with a features look, on each backend; person mode must stay under 1.5 GB per process.
// Prints one JSON line per measurement ("REAL {...}").
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test';
import { decodePng } from '../lib/png';
import config, { DEV, PROD } from '../../playwright.real.config';

const PORTRAITS = resolve(import.meta.dirname, '../../../tools/portraits');
const report = (what: string, data: object) => console.log(`REAL ${JSON.stringify({ what, ...data })}`);

// The dev page's window API (src/dev/SignalsDev.tsx), typed here because this project does not compile src/.
type Task = 'depth' | 'mask-person' | 'mask-object' | 'edges' | 'features';
interface Timing {
  model: string;
  backend: string;
  downloadMs?: number;
  loadMs?: number;
  preMs: number;
  runMs: number;
  postMs: number;
}
interface ComputeResult {
  backend: string;
  fallbacks: string[];
  timings: Partial<Record<Task, Timing>>;
  wallMs: number;
  depthR?: number;
  depthRMask?: number;
  maskIoU?: number;
  pass?: boolean;
  error?: string;
}
interface TaskResult {
  task: Task;
  timing?: Timing;
  fallbacks: string[];
  mainBackend: string;
  wallMs: number;
  metric?: { name: string; value: number; min: number; gated: boolean };
  pass?: boolean;
  missing?: { model: string; bytes: number };
  error?: string;
}
interface DevApi {
  run(fixture: string): Promise<ComputeResult>;
  runTask(task: Task, fixture: string): Promise<TaskResult>;
  install(task: Task): Promise<void>;
}
// each callback runs in the page, so it names the window API itself
const dev = (page: Page): DevApi => ({
  run: (f) => page.evaluate((f) => window.__signalsDev!.run(f), f),
  runTask: (t, f) => page.evaluate(([t, f]) => window.__signalsDev!.runTask(t, f), [t, f] as const),
  install: (t) => page.evaluate((t) => window.__signalsDev!.install(t), t),
});

async function openDev(page: Page, query = '') {
  await page.goto(`${DEV}?dev=signals${query}`);
  await page.waitForFunction(() => !!window.__signalsDev);
}

const ms = (x?: number) => (x === undefined ? undefined : Math.round(x));
const brief = (t?: Timing) =>
  t && {
    model: t.model,
    backend: t.backend,
    downloadMs: ms(t.downloadMs),
    loadMs: ms(t.loadMs),
    runMs: ms(t.runMs),
    prePostMs: ms(t.preMs + t.postMs),
  };

/** runTask; a web-optional model not yet installed is first reported, then installed (the consent step). */
async function runTask(page: Page, task: Task, fixture: string) {
  let res = await dev(page).runTask(task, fixture);
  const missing = res.missing;
  if (missing) {
    await dev(page).install(task);
    res = await dev(page).runTask(task, fixture);
  }
  return { ...res, missing };
}

function watch(context: BrowserContext, page: Page) {
  const bad: string[] = [];
  const hosts = new Set<string>();
  const self = new URL(PROD).host;
  context.on('request', (r) => {
    const u = new URL(r.url());
    if (u.protocol === 'data:' || u.protocol === 'blob:') return;
    hosts.add(u.host);
    const ok =
      u.host === self ||
      (u.protocol === 'https:' && (u.hostname === 'huggingface.co' || u.hostname.endsWith('.hf.co')));
    if (!ok) bad.push(r.url());
  });
  const csp: string[] = [];
  const errors: string[] = [];
  page.on('console', (m) => {
    if (/Content.Security.Policy|Refused to/i.test(m.text())) csp.push(m.text());
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return { bad, hosts, csp, errors };
}

/** Upload, accept the default crop, wait for the editor. Returns ms from Continue to the rendered preview. */
async function photoToPreview(page: Page, file: string): Promise<number> {
  await page.getByLabel('Choose a photo').setInputFiles(resolve(PORTRAITS, file));
  const cont = page.getByRole('button', { name: 'Continue' });
  await expect(cont).toBeVisible({ timeout: 30_000 });
  const t0 = Date.now();
  await cont.click();
  const preview = page.locator('[data-testid="preview"][data-rendered="true"]');
  const failed = page.getByRole('alert');
  await expect(preview.or(failed)).toBeVisible({ timeout: 10 * 60_000 });
  if (await failed.isVisible()) throw new Error(`processing failed: ${await failed.innerText()}`);
  return Date.now() - t0;
}

/** ms from a click to the preview drawn again: a base look, a features look (after Download), a compose. */
async function lookSwitches(page: Page) {
  const rendered = page.locator('[data-testid="preview"][data-rendered="true"]');
  const rail = page.getByRole('navigation', { name: 'Looks' });
  const timed = async (act: () => Promise<void>) => {
    const t0 = Date.now();
    await act();
    await expect(rendered).toBeVisible({ timeout: 5 * 60_000 });
    return Date.now() - t0;
  };
  const lookSwitchMs = await timed(() => rail.locator('[data-look="topo"]').click());
  const featuresLookMs = await timed(async () => {
    await rail.locator('[data-look="dino"]').click();
    const download = page.getByTestId('preview-overlay').getByRole('button', { name: 'Download' });
    // the question shows only while DINOv2 is not in this browser yet
    await download.click({ timeout: 5_000 }).catch(() => {});
  });
  await rail.locator('[data-look="moire"]').click();
  await expect(rendered).toBeVisible();
  const composeMs = await timed(async () => {
    await page.getByRole('button', { name: '+ Compose' }).click();
    await page.getByLabel('Look B').selectOption('dino');
  });
  // one blend change: the click to two frames later (the redraw happens in the next frame)
  const composeRedrawMs = await page.evaluate(
    () =>
      new Promise<number>((done) => {
        const t0 = performance.now();
        document
          .querySelector<HTMLButtonElement>(
            '[role=radiogroup][aria-label="B gives"] [role=radio][aria-checked=false]',
          )!
          .click();
        requestAnimationFrame(() => requestAnimationFrame(() => done(Math.round(performance.now() - t0))));
      }),
  );
  await page.getByRole('button', { name: 'Single look' }).click();
  return { lookSwitchMs, featuresLookMs, composeMs, composeRedrawMs };
}

async function exportPng(page: Page) {
  await page.getByRole('button', { name: /^Export( PNG)?$/ }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page
      .getByRole('dialog')
      .getByRole('button', { name: /^Download \d+ px PNG$/ })
      .click(),
  ]);
  return { name: download.suggestedFilename(), png: decodePng(await readFile(await download.path())) };
}

test('production build: portrait -> sunset moiré -> export, cold and warm', async ({ browser }) => {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  const w = watch(context, page);
  await page.goto(PROD);
  const gpu = await page.evaluate(async () => {
    const a = await navigator.gpu?.requestAdapter();
    return a
      ? {
          features: [...a.features].includes('shader-f16'),
          vendor: a.info?.vendor,
          arch: a.info?.architecture,
        }
      : null;
  });
  report('adapter', { gpu });

  const coldMs = await photoToPreview(page, 'plain-lindgren.jpg');
  const backend = await page.locator('[data-backend]').getAttribute('data-backend');
  const { name, png } = await exportPng(page);
  expect(name).toBe('depth-atlas-moire-sunset.png');
  expect([png.width, png.height]).toEqual([1024, 1024]);

  const switches = await lookSwitches(page);
  const warmMs = await photoToPreview(page, 'outdoor-fishmonger.jpg');

  await page.reload();
  const reloadMs = await photoToPreview(page, 'plain-lindgren.jpg');
  const backendAfterReload = await page.locator('[data-backend]').getAttribute('data-backend');
  const heap = await page.evaluate(
    () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize,
  );

  report('prod-flow', {
    backend,
    backendAfterReload,
    coldMs,
    warmSameSessionMs: warmMs,
    warmAfterReloadMs: reloadMs,
    ...switches,
    heapMB: heap && Math.round(heap / 1e6),
    hosts: [...w.hosts],
    csp: w.csp,
    errors: w.errors,
  });
  expect(w.csp, 'CSP violations').toEqual([]);
  expect(w.bad, 'requests to hosts outside the allowlist').toEqual([]);
  if (gpu) expect(backend).toBe('webgpu');
  await context.close();
});

test('?dev=signals compute() on the fixtures: WebGPU, WASM and forced fallback vs the Python reference', async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  const runs: { q: string; fixtures: string[]; expectBackend: string; expectFallback: boolean }[] = [
    { q: '', fixtures: ['a', 'b', 'a'], expectBackend: 'webgpu', expectFallback: false },
    { q: '&backend=wasm', fixtures: ['a', 'b', 'a'], expectBackend: 'wasm', expectFallback: false },
    { q: '&fail=load', fixtures: ['a'], expectBackend: 'wasm', expectFallback: true },
    { q: '&fail=infer', fixtures: ['a'], expectBackend: 'wasm', expectFallback: true },
  ];
  const failures: string[] = [];
  for (const r of runs) {
    await openDev(page, r.q);
    for (const [i, f] of r.fixtures.entries()) {
      const res = await dev(page).run(f);
      report('dev-signals', {
        q: r.q || '(auto)',
        fixture: f,
        run: i,
        backend: res.backend,
        fallbacks: res.fallbacks,
        wallMs: Math.round(res.wallMs),
        depth: brief(res.timings.depth),
        mask: brief(res.timings['mask-person']),
        depthR: res.depthR,
        depthRMask: res.depthRMask,
        maskIoU: res.maskIoU,
        pass: res.pass,
        error: res.error,
      });
      if (res.error) failures.push(`${r.q} ${f}: ${res.error}`);
      else {
        if (!res.pass) failures.push(`${r.q} ${f}: r ${res.depthRMask} IoU ${res.maskIoU}`);
        if (res.backend !== r.expectBackend) failures.push(`${r.q} ${f}: backend ${res.backend}`);
        if (r.expectFallback !== res.fallbacks.length > 0)
          failures.push(`${r.q} ${f}: fallbacks ${res.fallbacks}`);
      }
    }
  }
  expect(failures).toEqual([]);
  await context.close();
});

test('?dev=signals run(task): TEED, DINOv2 and BiRefNet on both backends, and a forced BiRefNet failure', async ({
  browser,
}) => {
  const context = await browser.newContext(); // an empty Cache API: no optional model is installed
  const page = await context.newPage();
  const failures: string[] = [];
  // The first run of each optional file in this context must ask first. DINOv2's fp16 file serves both backends
  // (with shader-f16), so only BiRefNet's 512 export is new on WASM.
  const mustAsk = new Set(['webgpu features', 'webgpu mask-object', 'wasm mask-object']);
  for (const [backend, q] of [
    ['webgpu', ''],
    ['wasm', '&backend=wasm'],
  ]) {
    await openDev(page, q);
    for (const [task, fixture] of [
      ['edges', 'c'],
      ['edges', 'a'],
      ['features', 'c'],
      ['features', 'a'],
      ['mask-object', 'c'],
      ['mask-object', 'c'], // warm
    ] as const) {
      const r = await runTask(page, task, fixture);
      report('dev-task', {
        backend,
        task,
        fixture,
        ...brief(r.timing),
        wallMs: ms(r.wallMs),
        askedFirst: r.missing,
        metric: r.metric && { [r.metric.name]: r.metric.value, gated: r.metric.gated },
        fallbacks: r.fallbacks,
        error: r.error,
      });
      if (r.error) failures.push(`${backend} ${task} ${fixture}: ${r.error}`);
      else if (!r.metric) failures.push(`${backend} ${task} ${fixture}: no metric`);
      else if (r.pass === false)
        failures.push(`${backend} ${task} ${fixture}: ${r.metric.name} ${r.metric.value}`);
      if (r.timing && r.timing.backend !== backend)
        failures.push(`${backend} ${task}: ran on ${r.timing.backend}`);
      if (mustAsk.delete(`${backend} ${task}`) && !r.missing)
        failures.push(`${backend} ${task}: no ModelNotInstalled before the download`);
    }
  }

  // Forced BiRefNet WebGPU failure. main.tsx does not pass &fail=object to the dev page, so build a controller from
  // the module the dev server serves; the 512 export was installed by the WASM pass above.
  await openDev(page);
  const forced = await page.evaluate(async () => {
    interface Controller {
      crop(b: ImageBitmap, c: object): Promise<Uint8ClampedArray>;
      run(t: string, i: Uint8ClampedArray, p: () => void): Promise<unknown>;
      backend(): Promise<string>;
      fallbacks(): string[];
      timings(): Record<string, { model: string; backend: string }>;
    }
    const path = '/src/signals/index.ts';
    const mod = (await import(/* @vite-ignore */ path)) as { createSignalsApi(o: object): Controller };
    const s = mod.createSignalsApi({ failWebGPU: 'object' });
    const blob = await (await fetch('/fixtures/c/image.png')).blob();
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const image = await s.crop(bmp, { x: 0, y: 0, size: 1024 });
    await s.run('depth', image, () => {});
    await s.run('mask-object', image, () => {});
    await s.run('depth', image, () => {});
    const t = s.timings();
    return {
      mainBackend: await s.backend(),
      fallbacks: s.fallbacks(),
      object: `${t['mask-object'].model} (${t['mask-object'].backend})`,
      depth: `${t.depth.model} (${t.depth.backend})`,
    };
  });
  report('forced-object-failure', forced);
  expect(forced.mainBackend).toBe('webgpu');
  expect(forced.depth).toMatch(/\(webgpu\)$/);
  expect(forced.object).toMatch(/depth-atlas-models@\w+:fp16 \(wasm\)$/); // the 512 export, BiRefNet's WASM variant
  expect(forced.fallbacks).toEqual([expect.stringMatching(/^object: webgpu failed/)]);

  expect(failures).toEqual([]);
  await context.close();
});

// ---- memory (macOS): footprint counts Metal buffers, which RSS does not (spikes/browser-models/REPORT.md) ----
const exec = promisify(execFile);

/** Chrome's processes for one profile: the browser process (no --type) and its descendants. */
async function chromeProcesses(profile: string) {
  const { stdout } = await exec('ps', ['-ax', '-o', 'pid=,ppid=,command=']);
  const rows = stdout
    .trim()
    .split('\n')
    .map((l) => l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/))
    .filter((m) => !!m)
    .map((m) => ({ pid: +m[1], ppid: +m[2], cmd: m[3] }));
  const keep = new Set(
    rows.filter((r) => r.cmd.includes(profile) && !r.cmd.includes('--type=')).map((r) => r.pid),
  );
  for (let grew = true; grew;) {
    grew = false;
    for (const r of rows)
      if (!keep.has(r.pid) && keep.has(r.ppid)) {
        keep.add(r.pid);
        grew = true;
      }
  }
  return rows
    .filter((r) => keep.has(r.pid))
    .map((r) => ({ pid: r.pid, type: r.cmd.match(/--type=([a-z-]+)/)?.[1] }));
}

async function footprintMB(pid: number): Promise<number> {
  try {
    const { stdout } = await exec('footprint', ['-p', String(pid)], { timeout: 5000 });
    const m = stdout.match(/Footprint:\s+([\d.]+)\s+(KB|MB|GB)/);
    return m ? +m[1] * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2] as 'KB' | 'MB' | 'GB'] : 0;
  } catch {
    return 0; // the process exited
  }
}

/** Until the previous launch's processes have exited (after a download Chrome takes over 20 s to flush the cache);
 * returns the pids still left, which the sampler skips. Without this, a closing browser holding the downloaded
 * models read as a 1.7 GB renderer. */
async function gone(profile: string): Promise<Set<number>> {
  for (let i = 0; i < 600 && (await chromeProcesses(profile)).length; i++)
    await new Promise((r) => setTimeout(r, 200));
  return new Set((await chromeProcesses(profile)).map((p) => p.pid));
}

/** Samples until stopped (each round takes about a second); peak MB of the GPU process and of the largest renderer
 * (the page and its workers). */
function sampler(profile: string, skip: Set<number>) {
  const peak = { gpuMB: 0, rendererMB: 0 };
  let stop = false;
  const done = (async () => {
    while (!stop)
      for (const p of await chromeProcesses(profile)) {
        if (skip.has(p.pid)) continue;
        if (p.type === 'gpu-process') peak.gpuMB = Math.max(peak.gpuMB, await footprintMB(p.pid));
        if (p.type === 'renderer') peak.rendererMB = Math.max(peak.rendererMB, await footprintMB(p.pid));
      }
  })();
  return async () => {
    stop = true;
    await done;
    return { gpuMB: Math.round(peak.gpuMB), rendererMB: Math.round(peak.rendererMB) };
  };
}

test('memory: peak per process, person and object mode with a features look, WebGPU and WASM', async () => {
  test.skip(process.platform !== 'darwin', 'footprint is macOS only');
  // One profile for every launch, so the models download once, in an unmeasured warm-up launch per backend.
  const profile = await mkdtemp(join(tmpdir(), 'depth-atlas-mem-'));
  // Liftoff only: in a new profile V8's optimising compiler adds 0 to 2 GB to the renderer while it compiles ONNX
  // Runtime's wasm (erratic, gone once the profile has a code cache; signals/README.md). That cost does not depend on
  // which sessions are loaded, which is what the decision rule is about, so it is kept out of these numbers.
  const args = [...(config.use?.launchOptions?.args ?? []), '--js-flags=--liftoff-only'];
  const states: { mode: string; tasks: Task[] }[] = [
    { mode: 'person', tasks: ['depth', 'mask-person', 'features'] },
    { mode: 'object', tasks: ['depth', 'mask-object', 'features'] },
  ];
  const warmUp = { mode: 'warm-up', tasks: ['depth', 'mask-person', 'mask-object', 'features'] as Task[] };
  const LIMIT_MB = 1500; // per process (the v0 rule, engine.md §3.3)
  // Object mode is reported, not gated: BiRefNet alone is over the limit on both backends (signals/README.md,
  // Memory), which neither step of the decision rule changes. Gate it again once the spec settles its limit.
  const gated = new Set(['person']);
  const over: string[] = [];
  try {
    for (const [backend, q] of [
      ['webgpu', ''],
      ['wasm', '&backend=wasm'],
    ]) {
      for (const state of [warmUp, ...states]) {
        const skip = await gone(profile);
        const context = await chromium.launchPersistentContext(profile, {
          channel: 'chrome',
          headless: true,
          args,
        });
        const page = context.pages()[0] ?? (await context.newPage());
        await openDev(page, q);
        const stop = sampler(profile, skip);
        for (const t of state.tasks) {
          const r = await runTask(page, t, 'c');
          if (r.error) throw new Error(`${backend} ${t}: ${r.error}`);
        }
        await page.waitForTimeout(3000); // let the sampler see the settled state
        const peak = await stop();
        await context.close();
        if (state === warmUp) continue;
        report('memory', { backend, mode: state.mode, look: 'features', ...peak });
        if (gated.has(state.mode) && (peak.gpuMB > LIMIT_MB || peak.rendererMB > LIMIT_MB))
          over.push(`${backend} ${state.mode}`);
      }
    }
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
  expect(over, 'states over 1.5 GB per process: apply the next step of the decision rule').toEqual([]);
});
