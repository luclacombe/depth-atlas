// ?parity=1 (dev/test only): a page that Playwright drives to render fixtures for the parity tests.
// window.__parity.render(fixture, effect, preset, overrides, subject) -> base64 PNG of exportPNG(1024). The
// subject mode picks the fixture's mask (person: mask.u8, object: mask-object.u8, scene: all ones), and the field
// groups a look reads are added from the fixture's model outputs first. Tests wait for window.__parity to exist (set
// once the renderer is up). Also: context loss (WEBGL_lose_context), field groups and render timing with a GPU sync,
// for tests/parity/context-loss.spec.ts, fields.spec.ts and perf.gpu.ts.
import { useEffect, useRef, useState } from 'react';
import type { SubjectMode } from '@/core/engine';
import { loadFixture, loadFixtureOutputs } from '@/core/fixtures';
import { resolveParams } from '@/core/params';
import type { CreateRenderer, EffectId, FieldGroup, FieldInputs, Renderer } from '@/core/renderer';
import type { TaskOutputs } from '@/core/signals-api';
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
    subject?: SubjectMode,
  ): Promise<string>;
  /** render() only: no export (e.g. while the context is lost) and no field groups added. */
  draw(
    fixture: string,
    effect: EffectId,
    preset: string,
    overrides?: Record<string, unknown>,
    subject?: SubjectMode,
  ): Promise<void>;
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
  /** Derive (worker) and texture upload times of the last setSignals, worker time per field group. */
  stats(): RenderStats;
  /** Adds a group for the current fixture from its model outputs, or with `fill` an edges field of that constant
   * and `length` values (fixtures without edges.u8; a wrong length drives the worker's error path). */
  addFields(group: FieldGroup, fill?: number, length?: number): Promise<void>;
  hasFields(group: FieldGroup): boolean;
  /** Test hook: `effect` declares `groups` (its LookInfo.fields) until the page reloads, so the FieldsMissing path
   * runs before any look reads a group. The renderer reads the same LookInfo object. */
  requireFields(effect: EffectId, groups: FieldGroup[]): void;
  /** gl.getError() after the last call: an upload with a wrong format or size shows up here. */
  glError(): number;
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

/** A group's model output from the fixture's task outputs (engine.md §4.2 FieldInputs; edges and dino only). */
function groupInput(
  outputs: Partial<TaskOutputs>,
  fixture: string,
  group: FieldGroup,
): FieldInputs[FieldGroup] {
  const task = group === 'edges' ? 'edges' : group === 'dino' ? 'features' : undefined;
  if (!task) return undefined; // relief, tone and fourier read the base fields only
  const out = outputs[task];
  if (!out) throw new Error(`fixture ${fixture} has no ${task} output`);
  return out;
}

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
    const outputCache = new Map<string, Promise<Partial<TaskOutputs>>>();
    const outputs = (fixture: string) => {
      if (!outputCache.has(fixture)) outputCache.set(fixture, loadFixtureOutputs(fixture));
      return outputCache.get(fixture)!;
    };
    const fixtureInput = async (fixture: string, group: FieldGroup) =>
      groupInput(await outputs(fixture), fixture, group);
    let current = ''; // `${fixture}/${subject}` of the signals the renderer holds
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
    /** The fixture's signals with the subject mode's mask (engine.md §2: the mode is only a choice of mask). */
    async function signals(fixture: string, subject: SubjectMode): Promise<RawSignals> {
      const raw = await loadFixture(fixture);
      if (subject === 'scene') return { ...raw, mask: new Float32Array(raw.mask.length).fill(1) };
      if (subject === 'object') {
        const mask = (await outputs(fixture))['mask-object'];
        if (!mask) throw new Error(`fixture ${fixture} has no mask-object output`);
        return { ...raw, mask };
      }
      return raw;
    }
    async function load(fixture: string, subject: SubjectMode = 'person') {
      const key = `${fixture}/${subject}`;
      if (!cache.has(key)) cache.set(key, signals(fixture, subject));
      if (current !== key) {
        current = ''; // until setSignals resolves: a failed load must not count as loaded
        await r.setSignals(await cache.get(key)!);
        current = key;
      }
    }
    async function draw(
      fixture: string,
      effect: EffectId,
      preset: string,
      overrides = {},
      subject: SubjectMode = 'person',
    ) {
      await load(fixture, subject);
      const t = performance.now();
      r.render(effect, paramsFor(effect, preset, overrides));
      lastMs = performance.now() - t;
      setStatus(`${fixture} ${effect}/${preset}`);
    }
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

    window.__parity = {
      async render(fixture, effect, preset, overrides = {}, subject = 'person') {
        await load(fixture, subject);
        for (const g of info(effect).fields)
          if (!r.hasFields(g)) await r.addFields(g, await fixtureInput(fixture, g));
        await draw(fixture, effect, preset, overrides, subject);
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
      async addFields(group, fill, length = REF_SIZE * REF_SIZE) {
        const fixture = current.split('/')[0];
        if (!fixture) throw new Error('addFields: no fixture loaded');
        if (fill === undefined) return r.addFields(group, await fixtureInput(fixture, group));
        if (group !== 'edges') throw new Error('addFields: fill is for edges only');
        return r.addFields('edges', new Float32Array(length).fill(fill));
      },
      hasFields: (group) => r.hasFields(group),
      requireFields(effect, groups) {
        info(effect).fields = groups;
      },
      glError: () => gl.getError(),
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
