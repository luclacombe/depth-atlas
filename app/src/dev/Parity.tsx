// ?parity=1 (dev/test only): a page that Playwright drives to render fixtures for the parity tests.
// window.__parity.render(fixture, effect, preset, overrides) -> base64 PNG of exportPNG(1024). Tests wait for
// window.__parity to exist (set once the renderer is up). Also: context loss (WEBGL_lose_context) and render
// timing with a GPU sync, for tests/parity/context-loss.spec.ts and tests/parity/perf.gpu.ts.
import { useEffect, useRef, useState } from 'react';
import { loadFixture } from '@/core/fixtures';
import { resolveParams } from '@/core/params';
import type { CreateRenderer, EffectId, Renderer } from '@/core/renderer';
import type { EffectInfo } from '@/core/effects';
import { REF_SIZE, type RawSignals } from '@/core/signals';
import { rendererStats, type RenderStats } from '@/render/renderer';

/** One timed look: render() plus a 1-pixel readPixels, which waits for the GPU (effects.md §6). */
export interface PerfResult {
  effect: EffectId;
  preset: string;
  /** first render: program compile + link + draw */
  firstMs: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  iters: number;
}

export interface ParityApi {
  render(
    fixture: string,
    effect: EffectId,
    preset: string,
    overrides?: Record<string, unknown>,
  ): Promise<string>;
  /** render() only, no export (e.g. while the context is lost). */
  draw(fixture: string, effect: EffectId, preset: string, overrides?: Record<string, unknown>): Promise<void>;
  /** exportPNG(1024) of the last render as base64; rejects if there is none (e.g. context lost). */
  exportPNG(): Promise<string>;
  /** Coordinate test (effects.md §5): synthetic signals, moiré classic with tilt 0, angle 0, lambda 4, solid
   * white ink on black, no dimming, Ks = kd = 0 (below the UI range: params bypass validation).
   * 'y': Kb = 0, so F = 0 and only the rows matter. 'x': depth is a step (0 left of column 512, 1 from it) and
   * Kb = 0.25, so F is a known bilinear ramp across columns 511-512 (texel lookup at X - 0.25). */
  coordinate(axis: 'x' | 'y'): Promise<string>;
  renderMs(): number | undefined;
  /** WEBGL_lose_context on the renderer's canvas; resolves once the event has been handled. */
  loseContext(): Promise<void>;
  restoreContext(): Promise<void>;
  /** Times each look `iters` times after a warm-up (see PerfResult). */
  perf(fixture: string, looks: { effect: EffectId; preset: string }[], iters: number): Promise<PerfResult[]>;
  /** The GL renderer string (unmasked where the browser allows it). */
  gpu(): string;
  /** Derive (worker) and texture upload times of the last setSignals. */
  stats(): RenderStats;
}

declare global {
  interface Window {
    __parity?: ParityApi;
  }
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const quantile = (sorted: number[], q: number) =>
  sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];

/** Waits for the next `type` event on the canvas, after `trigger` ran. */
function nextEvent(canvas: HTMLCanvasElement, type: string, trigger: () => void): Promise<void> {
  return new Promise((resolve) => {
    // registered after the renderer's own listener, so it runs once the renderer has handled the event
    canvas.addEventListener(type, () => setTimeout(resolve, 0), { once: true });
    trigger();
  });
}

export default function Parity({
  createRenderer,
  effects,
}: {
  createRenderer: CreateRenderer;
  effects: EffectInfo[];
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState('idle');
  useEffect(() => {
    const cv = canvas.current!;
    const r: Renderer = createRenderer(cv);
    const gl = cv.getContext('webgl2')!; // the renderer's own context (one per canvas)
    const lose = gl.getExtension('WEBGL_lose_context');
    const cache = new Map<string, Promise<RawSignals>>();
    let current = '';
    let lastMs: number | undefined;

    const info = (effect: EffectId) => {
      const e = effects.find((x) => x.id === effect);
      if (!e) throw new Error(`unknown effect ${effect}`);
      return e;
    };
    /** resolveParams, but an unknown preset id is an error (resolveParams would quietly use presets[0]). */
    const paramsFor = (effect: EffectId, preset: string, overrides: Record<string, unknown> = {}) => {
      const e = info(effect);
      if (!e.presets.some((p) => p.id === preset)) throw new Error(`unknown preset ${effect}/${preset}`);
      return resolveParams(e, preset, overrides);
    };
    async function load(fixture: string) {
      if (!cache.has(fixture)) cache.set(fixture, loadFixture(fixture));
      if (current !== fixture) {
        await r.setSignals(await cache.get(fixture)!);
        current = fixture;
      }
    }
    async function draw(fixture: string, effect: EffectId, preset: string, overrides = {}) {
      await load(fixture);
      const t = performance.now();
      r.render(effect, paramsFor(effect, preset, overrides));
      lastMs = performance.now() - t;
      setStatus(`${fixture} ${effect}/${preset}`);
    }
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

    window.__parity = {
      async render(fixture, effect, preset, overrides = {}) {
        await draw(fixture, effect, preset, overrides);
        return toBase64(await r.exportPNG(1024));
      },
      draw,
      exportPNG: async () => toBase64(await r.exportPNG(1024)),
      async coordinate(axis) {
        const n = REF_SIZE;
        const depth = new Float32Array(n * n);
        for (let y = 0; y < n; y++)
          for (let x = 0; x < n; x++)
            depth[y * n + x] = axis === 'x' ? (x >= n / 2 ? 1 : 0) : (x + y) / (2 * (n - 1));
        const raw: RawSignals = {
          size: n,
          image: new Uint8ClampedArray(n * n * 4).fill(128),
          depth,
          mask: new Float32Array(n * n).fill(1),
          meta: { depthModel: 'synthetic', maskModel: 'synthetic', backend: 'wasm', ms: 0 },
        };
        await r.setSignals(raw);
        current = '';
        r.render('moire', {
          ...resolveParams(info('moire'), 'sunset'),
          ...{
            Kb: axis === 'x' ? 0.25 : 0,
            Ks: 0,
            kd: 0,
            tilt: 0,
            angle: 0,
            lambda: 4,
            bgDim: 1,
            inkMode: 'solid',
            ink0: '#ffffff',
            bg: '#000000',
          },
        });
        setStatus(`coordinate ${axis}`);
        return toBase64(await r.exportPNG(1024));
      },
      renderMs: () => lastMs,
      loseContext() {
        if (!lose) return Promise.reject(new Error('WEBGL_lose_context unavailable'));
        return nextEvent(cv, 'webglcontextlost', () => lose.loseContext());
      },
      restoreContext() {
        if (!lose) return Promise.reject(new Error('WEBGL_lose_context unavailable'));
        return nextEvent(cv, 'webglcontextrestored', () => lose.restoreContext());
      },
      async perf(fixture, looks, iters) {
        await load(fixture);
        const out: PerfResult[] = [];
        for (const { effect, preset } of looks) {
          const params = paramsFor(effect, preset);
          let t = performance.now();
          r.render(effect, params);
          sync();
          const firstMs = performance.now() - t;
          for (let i = 0; i < 3; i++) {
            r.render(effect, params);
            sync();
          }
          const ms: number[] = [];
          for (let i = 0; i < iters; i++) {
            t = performance.now();
            r.render(effect, params);
            sync();
            ms.push(performance.now() - t);
          }
          ms.sort((a, b) => a - b);
          out.push({
            effect,
            preset,
            firstMs,
            medianMs: quantile(ms, 0.5),
            p95Ms: quantile(ms, 0.95),
            maxMs: ms[ms.length - 1],
            iters,
          });
          setStatus(`perf ${effect}/${preset}`);
        }
        return out;
      },
      gpu() {
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return String(gl.getParameter(dbg ? dbg.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      },
      stats: () => ({ ...rendererStats(r) }),
    };
    return () => {
      delete window.__parity;
      r.dispose();
    };
  }, [createRenderer, effects]);
  return (
    <main className="p-4">
      <h1 className="text-lg font-semibold">Parity</h1>
      <p data-testid="parity-status" className="text-sm text-muted-foreground">
        {status}
      </p>
      <canvas ref={canvas} width={256} height={256} className="mt-2 size-64 border" />
    </main>
  );
}
