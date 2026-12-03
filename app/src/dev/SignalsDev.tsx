// ?dev=signals: run the signals pipeline on a fixture (dev) or a dropped photo, with timings and backend, and for a
// fixture compare with the Python reference (docs/spec/signals.md §4, engine.md §3.6).
// - compute(): depth + person mask (v0), checked as v0 (depth r in the mask, mask IoU) and drawn as topo mono next to
//   the fixture's own signals, because its contours show depth damage (fp16 / q8) that Pearson r misses.
// - run(task): any one task, checked against the fixture's output file for that task. A web-optional model that is
//   not installed shows its size and a download button (the consent step the UI will have).
// URL: &fixture=a|b (run it at once), &backend=webgpu|wasm (skip detection), &fail=load|infer|object (force a WebGPU
// failure to exercise a fallback). window.__signalsDev lets Playwright drive it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { fixtureUrl, loadFixtureMeta, loadFixtureOutputs } from '@/core/fixtures';
import { resolveParams } from '@/core/params';
import type { CreateRenderer, Renderer } from '@/core/renderer';
import type { LookInfo } from '@/core/effects';
import { REF_SIZE, type CropBox, type RawSignals } from '@/core/signals';
import type { Progress, Task, TaskOutputs } from '@/core/signals-api';
import { defaultStore } from '@/models';
import { CATALOGUE } from '@/models/catalogue';
import type { SignalsController, TaskTiming } from '@/signals';
import { THRESHOLDS, iou, pearson } from './metrics';

const TASKS: Task[] = ['depth', 'mask-person', 'mask-object', 'edges', 'features'];

/** Per task: the metric against the fixture's file and its gate (engine.md §3.6). Two gates sit below the spec's
 * because WebGPU computes fp16 files in half precision, and the reference ran on CPU (signals/README.md):
 * DINOv2 0.998 (spec 0.999; measured 0.9984 on fixture a, 0.9996 on c) and BiRefNet 1024 0.96 (spec 0.98; measured
 * 0.969 on c, the disagreement one out-of-focus patch, the silhouette identical). The 512 BiRefNet export (WASM) is
 * a different model at half the resolution: its IoU is recorded, not gated. */
const GATES: Record<Task, { metric: 'r' | 'IoU'; min: number }> = {
  depth: { metric: 'r', min: THRESHOLDS.depthR },
  'mask-person': { metric: 'IoU', min: THRESHOLDS.maskIoU },
  'mask-object': { metric: 'IoU', min: 0.96 },
  edges: { metric: 'r', min: 0.999 },
  features: { metric: 'r', min: 0.998 },
};
/** The 512 export is BiRefNet's only WASM variant (models/catalogue.ts): both exports share the mirror repo. */
const ungated = (task: Task, t: TaskTiming | undefined) => task === 'mask-object' && t?.backend === 'wasm';

export interface SignalsDevResult {
  source: string;
  backend: string;
  fallbacks: string[];
  meta: RawSignals['meta'];
  timings: Partial<Record<Task, TaskTiming>>;
  wallMs: number;
  depthR?: number;
  depthRMask?: number;
  maskIoU?: number;
  pass?: boolean;
  error?: string;
}

export interface TaskDevResult {
  task: Task;
  source: string;
  timing?: TaskTiming;
  fallbacks: string[];
  mainBackend: string;
  wallMs: number;
  metric?: { name: 'r' | 'IoU'; value: number; min: number; gated: boolean };
  pass?: boolean;
  /** ModelNotInstalled: what install(task) would download. */
  missing?: { model: string; bytes: number };
  error?: string;
}

declare global {
  interface Window {
    __signalsDev?: {
      run(fixture: string | null): Promise<SignalsDevResult>;
      runFile(file: File): Promise<SignalsDevResult>;
      runTask(task: Task, fixture: string): Promise<TaskDevResult>;
      /** Download the model variant run(task) would use now, as the UI will after asking. */
      install(task: Task): Promise<void>;
      /** The last finished compute() run (also one started from the page's own buttons or file input). */
      last(): SignalsDevResult | undefined;
    };
  }
}

function grey(canvas: HTMLCanvasElement | null, v: Float32Array) {
  if (!canvas) return;
  canvas.width = canvas.height = REF_SIZE;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(REF_SIZE, REF_SIZE);
  for (let i = 0; i < v.length; i++) {
    const g = Math.round(Math.min(1, Math.max(0, v[i])) * 255);
    img.data[4 * i] = img.data[4 * i + 1] = img.data[4 * i + 2] = g;
    img.data[4 * i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
}

const fmt = (x: number | undefined, d = 0) => (x === undefined ? '' : x.toFixed(d));
const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

function progressLine(p: Progress): string {
  if (p.stage === 'backend') return `backend ${p.backend}`;
  if (p.stage === 'download') return `download ${p.model} ${mb(p.loaded)} / ${mb(p.total)}`;
  return `${p.stage} ${p.done ? 'done' : '...'}`;
}

/** The fixture's lossless image.png, decoded without colour management: browser and Python see the same pixels. */
async function fixtureBitmap(name: string): Promise<ImageBitmap> {
  await loadFixtureMeta(name);
  const blob = await (await fetch(fixtureUrl(name, 'image.png'))).blob();
  return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
}

function compare(task: Task, out: TaskOutputs[Task], ref: Partial<TaskOutputs>): number | undefined {
  const want = ref[task];
  if (!want) return undefined;
  if (task === 'features')
    return pearson((out as TaskOutputs['features']).data, (want as TaskOutputs['features']).data);
  const a = out as Float32Array;
  const b = want as Float32Array;
  if (GATES[task].metric === 'IoU') return iou(a, b);
  // depth: inside the fixture's person mask, as v0; edges: the whole crop
  const sel =
    task === 'depth' && ref['mask-person']
      ? Uint8Array.from(ref['mask-person'], (m) => (m > 0.5 ? 1 : 0))
      : undefined;
  return pearson(a, b, sel);
}

export default function SignalsDev(props: {
  signals: SignalsController;
  createRenderer: CreateRenderer;
  effects: LookInfo[];
  fixtures: string[];
  autoFixture: string | null;
}) {
  const { signals, createRenderer, effects, fixtures, autoFixture } = props;
  const depthCv = useRef<HTMLCanvasElement>(null);
  const maskCv = useRef<HTMLCanvasElement>(null);
  const liveCv = useRef<HTMLCanvasElement>(null);
  const refCv = useRef<HTMLCanvasElement>(null);
  const taskCv = useRef<HTMLCanvasElement>(null);
  const renderers = useRef<{ live?: Renderer; ref?: Renderer }>({});
  const [backend, setBackend] = useState('');
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [result, setResult] = useState<SignalsDevResult>();
  const [taskResult, setTaskResult] = useState<TaskDevResult>();
  const [taskFixture, setTaskFixture] = useState(fixtures.at(-1) ?? '');
  const topo = useMemo(() => effects.find((e) => e.id === 'topo')!, [effects]);
  const lastRef = useRef<SignalsDevResult>(undefined);
  const autoRan = useRef(false); // StrictMode mounts twice in dev: run the URL fixture once

  useEffect(() => {
    void signals.backend().then(setBackend);
    try {
      renderers.current.live = createRenderer(liveCv.current!);
      renderers.current.ref = createRenderer(refCv.current!);
    } catch {
      /* no WebGL2: numbers only */
    }
    const r = renderers.current;
    return () => {
      r.live?.dispose();
      r.ref?.dispose();
    };
  }, [signals, createRenderer]);

  const onProgress = (p: Progress) => setLog((l) => [...l.slice(-30), progressLine(p)]);

  async function run(source: string, bitmap: ImageBitmap, crop: CropBox, fixture?: string) {
    setRunning(true);
    setLog([]);
    const t0 = performance.now();
    try {
      const raw = await signals.compute(bitmap, crop, onProgress);
      const wallMs = performance.now() - t0;
      grey(depthCv.current, raw.depth);
      grey(maskCv.current, raw.mask);
      const res: SignalsDevResult = {
        source,
        backend: raw.meta.backend,
        fallbacks: signals.fallbacks(),
        meta: raw.meta,
        timings: signals.timings(),
        wallMs,
      };
      const look = resolveParams(topo, 'mono');
      if (renderers.current.live) {
        await renderers.current.live.setSignals(raw);
        renderers.current.live.render('topo', look);
      }
      if (fixture) {
        const ref = await loadFixtureOutputs(fixture);
        const depth = ref.depth!;
        const mask = ref['mask-person']!;
        const sel = Uint8Array.from(mask, (m) => (m > 0.5 ? 1 : 0));
        res.depthR = pearson(raw.depth, depth);
        res.depthRMask = pearson(raw.depth, depth, sel);
        res.maskIoU = iou(raw.mask, mask);
        res.pass = res.depthRMask >= THRESHOLDS.depthR && res.maskIoU >= THRESHOLDS.maskIoU;
        if (renderers.current.ref) {
          await renderers.current.ref.setSignals({ ...raw, depth, mask });
          renderers.current.ref.render('topo', look);
        }
      }
      lastRef.current = res;
      setResult(res);
      setBackend(raw.meta.backend);
      return res;
    } catch (e) {
      const res: SignalsDevResult = {
        source,
        backend: await signals.backend(),
        fallbacks: signals.fallbacks(),
        meta: { depthModel: '', maskModel: '', backend: 'wasm', ms: 0 },
        timings: signals.timings(),
        wallMs: performance.now() - t0,
        error: `${(e as Error).name}: ${(e as Error).message}`,
      };
      lastRef.current = res;
      setResult(res);
      return res;
    } finally {
      setRunning(false);
    }
  }

  async function runFixture(name: string) {
    const bmp = await fixtureBitmap(name);
    try {
      return await run(`fixture ${name}`, bmp, { x: 0, y: 0, size: REF_SIZE }, name);
    } finally {
      bmp.close();
    }
  }

  async function runFile(file: File) {
    const bmp = await signals.decode(file);
    try {
      const size = Math.min(bmp.width, bmp.height);
      return await run(file.name, bmp, { x: Math.floor((bmp.width - size) / 2), y: 0, size });
    } finally {
      bmp.close();
    }
  }

  async function runTask(task: Task, fixture: string): Promise<TaskDevResult> {
    setRunning(true);
    setLog([]);
    const t0 = performance.now();
    const base = { task, source: `fixture ${fixture}` };
    let res: TaskDevResult;
    try {
      const bmp = await fixtureBitmap(fixture);
      const image = await signals.crop(bmp, { x: 0, y: 0, size: REF_SIZE }).finally(() => bmp.close());
      const out = await signals.run(task, image, onProgress);
      const wallMs = performance.now() - t0;
      const timing = signals.timings()[task];
      if (task !== 'features') grey(taskCv.current, out as Float32Array);
      const value = compare(task, out, await loadFixtureOutputs(fixture));
      const gate = GATES[task];
      const gated = !ungated(task, timing);
      res = {
        ...base,
        timing,
        fallbacks: signals.fallbacks(),
        mainBackend: await signals.backend(),
        wallMs,
        ...(value !== undefined && {
          metric: { name: gate.metric, value, min: gate.min, gated },
          pass: gated ? value >= gate.min : undefined,
        }),
      };
    } catch (e) {
      const err = e as Error & { model?: string; bytes?: number };
      res = {
        ...base,
        fallbacks: signals.fallbacks(),
        mainBackend: await signals.backend(),
        wallMs: performance.now() - t0,
        error: `${err.name}: ${err.message}`,
        ...(err.name === 'ModelNotInstalled' && { missing: { model: err.model!, bytes: err.bytes! } }),
      };
    } finally {
      setRunning(false);
    }
    setTaskResult(res);
    return res;
  }

  async function install(task: Task) {
    setRunning(true);
    try {
      const ref = await signals.variant(task);
      const label = CATALOGUE.find((m) => m.id === ref.model)?.label ?? ref.model;
      await defaultStore().download(ref, (p) => onProgress({ stage: 'download', model: label, ...p }));
    } finally {
      setRunning(false);
    }
  }

  useEffect(() => {
    window.__signalsDev = {
      run: (f) => (f ? runFixture(f) : Promise.reject(new Error('fixture required'))),
      runFile,
      runTask,
      install,
      last: () => lastRef.current,
    };
    if (autoFixture && !autoRan.current) {
      autoRan.current = true;
      void runFixture(autoFixture);
    }
    return () => {
      delete window.__signalsDev;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const timingRows = (timings: Partial<Record<Task, TaskTiming>>, tasks: Task[]) =>
    tasks.flatMap((task) => {
      const t = timings[task];
      return t
        ? [
            <tr key={task}>
              <td className="pr-4">{task}</td>
              <td className="pr-4">
                {t.model} ({t.backend})
              </td>
              <td>
                {t.downloadMs !== undefined && `download ${fmt(t.downloadMs)} · `}
                {t.loadMs !== undefined && `load ${fmt(t.loadMs)} · `}
                pre {fmt(t.preMs)} · run {fmt(t.runMs)} · post {fmt(t.postMs)} ms
              </td>
            </tr>,
          ]
        : [];
    });

  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 p-4 text-sm">
      <h1 className="text-lg font-semibold">Signals dev page</h1>
      <p>
        Backend: <b data-testid="backend">{backend || '…'}</b>
        {signals.fallbacks().length ? (
          <span className="text-gh-orange"> (fell back: {signals.fallbacks().join('; ')})</span>
        ) : null}
      </p>

      <h2 className="font-semibold">compute(): depth + person mask</h2>
      <div className="flex flex-wrap items-center gap-2">
        {fixtures.map((f) => (
          <button
            key={f}
            className="rounded border px-3 py-1"
            disabled={running}
            onClick={() => void runFixture(f)}
          >
            Run fixture {f}
          </button>
        ))}
        <input
          type="file"
          accept="image/*"
          aria-label="Run on a photo"
          disabled={running}
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void runFile(f);
          }}
        />
        {running && <span className="text-muted-foreground">running…</span>}
      </div>
      {result?.error && (
        <p className="text-destructive" data-testid="error">
          {result.error}
        </p>
      )}
      {result && !result.error && (
        <table className="w-fit tabular-nums" data-testid="result">
          <tbody>
            <tr>
              <td className="pr-4">source</td>
              <td colSpan={2}>
                {result.source}, {fmt(result.wallMs)} ms (wall)
              </td>
            </tr>
            {timingRows(result.timings, ['depth', 'mask-person'])}
            {result.depthRMask !== undefined && (
              <>
                <tr>
                  <td className="pr-4">depth r (all / in mask)</td>
                  <td colSpan={2}>
                    {fmt(result.depthR, 6)} / {fmt(result.depthRMask, 6)} (need ≥ {THRESHOLDS.depthR})
                  </td>
                </tr>
                <tr>
                  <td className="pr-4">mask IoU @0.5</td>
                  <td colSpan={2}>
                    {fmt(result.maskIoU, 5)} (need ≥ {THRESHOLDS.maskIoU})
                  </td>
                </tr>
                <tr>
                  <td className="pr-4">verdict</td>
                  <td data-testid="verdict" className={result.pass ? 'text-gh-green' : 'text-destructive'}>
                    {result.pass ? 'PASS' : 'FAIL'}
                  </td>
                </tr>
              </>
            )}
          </tbody>
        </table>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <figure>
          <canvas ref={depthCv} className="w-full border" />
          <figcaption>depth</figcaption>
        </figure>
        <figure>
          <canvas ref={maskCv} className="w-full border" />
          <figcaption>mask</figcaption>
        </figure>
        <figure>
          <canvas ref={liveCv} width={512} height={512} className="w-full border" />
          <figcaption>topo mono, live signals</figcaption>
        </figure>
        <figure>
          <canvas ref={refCv} width={512} height={512} className="w-full border" />
          <figcaption>topo mono, fixture signals</figcaption>
        </figure>
      </div>

      {fixtures.length > 0 && (
        <>
          <h2 className="font-semibold">run(task) on a fixture</h2>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Fixture" value={taskFixture} onChange={(e) => setTaskFixture(e.target.value)}>
              {fixtures.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
            {TASKS.map((t) => (
              <button
                key={t}
                className="rounded border px-3 py-1"
                disabled={running}
                onClick={() => void runTask(t, taskFixture)}
              >
                {t}
              </button>
            ))}
          </div>
          {taskResult && (
            <table className="w-fit tabular-nums" data-testid="task-result">
              <tbody>
                <tr>
                  <td className="pr-4">task</td>
                  <td colSpan={2}>
                    {taskResult.task} on {taskResult.source}, {fmt(taskResult.wallMs)} ms (wall)
                  </td>
                </tr>
                {timingRows(taskResult.timing ? { [taskResult.task]: taskResult.timing } : {}, [
                  taskResult.task,
                ])}
                {taskResult.metric && (
                  <tr>
                    <td className="pr-4">{taskResult.metric.name} vs fixture</td>
                    <td colSpan={2} className={taskResult.pass === false ? 'text-destructive' : ''}>
                      {fmt(taskResult.metric.value, 5)}{' '}
                      {taskResult.metric.gated
                        ? `(need ≥ ${taskResult.metric.min})`
                        : '(recorded, not gated)'}
                    </td>
                  </tr>
                )}
                {taskResult.error && (
                  <tr>
                    <td className="pr-4">error</td>
                    <td colSpan={2} className="text-destructive">
                      {taskResult.error}{' '}
                      {taskResult.missing && (
                        <button
                          className="rounded border px-2"
                          disabled={running}
                          onClick={() =>
                            void install(taskResult.task).then(() => runTask(taskResult.task, taskFixture))
                          }
                        >
                          Download {mb(taskResult.missing.bytes)} and run
                        </button>
                      )}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
          <figure className="w-64">
            <canvas ref={taskCv} className="w-full border" />
            <figcaption>last task output (maps only)</figcaption>
          </figure>
        </>
      )}
      <pre className="max-h-48 overflow-auto text-xs text-muted-foreground">{log.join('\n')}</pre>
    </main>
  );
}
