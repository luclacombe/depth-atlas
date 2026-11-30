// ?dev=signals: run the signals pipeline on a fixture (dev) or a dropped photo, show depth + mask with timings and
// backend, and for a fixture compare with the Python reference (docs/spec/signals.md §4).
// URL: &fixture=a|b (run it at once), &backend=webgpu|wasm (skip detection), &fail=load|infer (force a WebGPU
// failure to exercise the WASM fallback). window.__signalsDev.run() lets Playwright drive it.
//
// The side-by-side check renders topo mono (signals.md §4): its contours show local depth damage (fp16 / q8
// weights) that Pearson r misses. M1 used moiré sunset, the only shader then.
import { useEffect, useMemo, useRef, useState } from 'react';
import { decodeDepthU16, decodeMaskU8, fixtureUrl, loadFixtureMeta } from '@/core/fixtures';
import { resolveParams } from '@/core/params';
import type { CreateRenderer, Renderer } from '@/core/renderer';
import type { EffectInfo } from '@/core/effects';
import { REF_SIZE, type CropBox, type RawSignals } from '@/core/signals';
import type { SignalsController, Timings } from '@/signals';
import { THRESHOLDS, iou, pearson } from './metrics';

export interface SignalsDevResult {
  source: string;
  backend: string;
  fallbacks: string[];
  meta: RawSignals['meta'];
  timings?: Timings;
  wallMs: number;
  depthR?: number;
  depthRMask?: number;
  maskIoU?: number;
  pass?: boolean;
  error?: string;
}

declare global {
  interface Window {
    __signalsDev?: {
      run(fixture: string | null): Promise<SignalsDevResult>;
      runFile(file: File): Promise<SignalsDevResult>;
      /** The last finished run (also one started from the page's own buttons or file input). */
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

async function fixtureReference(name: string) {
  const [d, m] = await Promise.all([
    fetch(fixtureUrl(name, 'depth.u16')).then((r) => r.arrayBuffer()),
    fetch(fixtureUrl(name, 'mask.u8')).then((r) => r.arrayBuffer()),
  ]);
  return { depth: decodeDepthU16(d), mask: decodeMaskU8(m) };
}

export default function SignalsDev(props: {
  signals: SignalsController;
  createRenderer: CreateRenderer;
  effects: EffectInfo[];
  fixtures: string[];
  autoFixture: string | null;
}) {
  const { signals, createRenderer, effects, fixtures, autoFixture } = props;
  const depthCv = useRef<HTMLCanvasElement>(null);
  const maskCv = useRef<HTMLCanvasElement>(null);
  const liveCv = useRef<HTMLCanvasElement>(null);
  const refCv = useRef<HTMLCanvasElement>(null);
  const renderers = useRef<{ live?: Renderer; ref?: Renderer }>({});
  const [backend, setBackend] = useState('');
  const [running, setRunning] = useState(false);
  const [log, setLog] = useState<string[]>([]);
  const [result, setResult] = useState<SignalsDevResult>();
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

  async function run(
    source: string,
    bitmap: ImageBitmap,
    crop: CropBox,
    fixture?: string,
  ): Promise<SignalsDevResult> {
    setRunning(true);
    setLog([]);
    const t0 = performance.now();
    try {
      const raw = await signals.compute(bitmap, crop, (p) =>
        setLog((l) => [
          ...l.slice(-30),
          p.stage === 'backend'
            ? `backend ${p.backend}`
            : p.stage === 'download'
              ? `download ${p.model} ${(p.loaded / 1e6).toFixed(1)}/${(p.total / 1e6).toFixed(1)} MB`
              : `${p.stage} ${p.done ? 'done' : '...'}`,
        ]),
      );
      const wallMs = performance.now() - t0;
      grey(depthCv.current, raw.depth);
      grey(maskCv.current, raw.mask);
      const res: SignalsDevResult = {
        source,
        backend: raw.meta.backend,
        fallbacks: signals.fallbacks(),
        meta: raw.meta,
        timings: signals.lastTimings(),
        wallMs,
      };
      const look = resolveParams(topo, 'mono');
      if (renderers.current.live) {
        await renderers.current.live.setSignals(raw);
        renderers.current.live.render('topo', look);
      }
      if (fixture) {
        const ref = await fixtureReference(fixture);
        const sel = Uint8Array.from(ref.mask, (m) => (m > 0.5 ? 1 : 0));
        res.depthR = pearson(raw.depth, ref.depth);
        res.depthRMask = pearson(raw.depth, ref.depth, sel);
        res.maskIoU = iou(raw.mask, ref.mask);
        res.pass = res.depthRMask >= THRESHOLDS.depthR && res.maskIoU >= THRESHOLDS.maskIoU;
        if (renderers.current.ref) {
          await renderers.current.ref.setSignals({ ...raw, depth: ref.depth, mask: ref.mask });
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
    // The fixture's lossless image.png, decoded without colour management: browser and Python see the same pixels.
    await loadFixtureMeta(name);
    const blob = await (await fetch(fixtureUrl(name, 'image.png'))).blob();
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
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

  useEffect(() => {
    window.__signalsDev = {
      run: (f) => (f ? runFixture(f) : Promise.reject(new Error('fixture required'))),
      runFile,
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

  const t = result?.timings;
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-4 p-4 text-sm">
      <h1 className="text-lg font-semibold">Signals dev page</h1>
      <p>
        Backend: <b data-testid="backend">{backend || '…'}</b>
        {result?.fallbacks.length ? (
          <span className="text-gh-orange"> (fell back: {result.fallbacks.join('; ')})</span>
        ) : null}
      </p>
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
              <td>{result.source}</td>
            </tr>
            <tr>
              <td className="pr-4">models</td>
              <td>
                {result.meta.depthModel} · {result.meta.maskModel}
              </td>
            </tr>
            <tr>
              <td className="pr-4">total (wall)</td>
              <td>{fmt(result.wallMs)} ms</td>
            </tr>
            {t && (
              <>
                <tr>
                  <td className="pr-4">import / load</td>
                  <td>
                    {fmt(t.importMs)} / {fmt(t.loadMs)} ms
                  </td>
                </tr>
                <tr>
                  <td className="pr-4">crop</td>
                  <td>{fmt(t.cropMs)} ms</td>
                </tr>
                <tr>
                  <td className="pr-4">depth pre / run / post</td>
                  <td>
                    {fmt(t.depthPreMs)} / {fmt(t.depthMs)} / {fmt(t.depthPostMs)} ms
                  </td>
                </tr>
                <tr>
                  <td className="pr-4">mask pre / run / post</td>
                  <td>
                    {fmt(t.maskPreMs)} / {fmt(t.maskMs)} / {fmt(t.maskPostMs)} ms
                  </td>
                </tr>
                <tr>
                  <td className="pr-4">WASM threads</td>
                  <td>{t.numThreads ?? '?'}</td>
                </tr>
              </>
            )}
            {result.depthRMask !== undefined && (
              <>
                <tr>
                  <td className="pr-4">depth r (all / in mask)</td>
                  <td>
                    {fmt(result.depthR, 6)} / {fmt(result.depthRMask, 6)} (need ≥ {THRESHOLDS.depthR})
                  </td>
                </tr>
                <tr>
                  <td className="pr-4">mask IoU @0.5</td>
                  <td>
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
      <pre className="max-h-48 overflow-auto text-xs text-muted-foreground">{log.join('\n')}</pre>
    </main>
  );
}
