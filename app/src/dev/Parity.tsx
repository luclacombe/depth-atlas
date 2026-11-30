// ?parity=1 (dev/test only): a page that Playwright drives to render fixtures for the parity tests.
// window.__parity.render(fixture, effect, preset, overrides) -> base64 PNG of exportPNG(1024). Tests wait for
// window.__parity to exist (set once the renderer is up).
import { useEffect, useRef, useState } from 'react';
import { loadFixture } from '@/core/fixtures';
import { resolveParams } from '@/core/params';
import type { CreateRenderer, EffectId, Renderer } from '@/core/renderer';
import type { EffectInfo } from '@/core/effects';
import { REF_SIZE, type RawSignals } from '@/core/signals';

declare global {
  interface Window {
    __parity?: {
      render(
        fixture: string,
        effect: EffectId,
        preset: string,
        overrides?: Record<string, unknown>,
      ): Promise<string>;
      /** Coordinate test (effects.md §5): synthetic signals, moiré classic with tilt 0, angle 0, lambda 4, solid
       * white ink on black, no dimming, Ks = kd = 0 (below the UI range: params bypass validation).
       * 'y': Kb = 0, so F = 0 and only the rows matter. 'x': depth is a step (0 left of column 512, 1 from it) and
       * Kb = 0.25, so F is a known bilinear ramp across columns 511-512 (texel lookup at X - 0.25). */
      coordinate(axis: 'x' | 'y'): Promise<string>;
      renderMs(): number | undefined;
    };
  }
}

async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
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
    const r: Renderer = createRenderer(canvas.current!);
    const cache = new Map<string, Promise<RawSignals>>();
    let current = '';
    let lastMs: number | undefined;
    window.__parity = {
      async render(fixture, effect, preset, overrides = {}) {
        const info = effects.find((e) => e.id === effect);
        if (!info) throw new Error(`unknown effect ${effect}`);
        if (!cache.has(fixture)) cache.set(fixture, loadFixture(fixture));
        if (current !== fixture) {
          await r.setSignals(await cache.get(fixture)!);
          current = fixture;
        }
        const t = performance.now();
        r.render(effect, resolveParams(info, preset, overrides));
        lastMs = performance.now() - t;
        setStatus(`${fixture} ${effect}/${preset}`);
        return toBase64(await r.exportPNG(1024));
      },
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
        const moire = effects.find((e) => e.id === 'moire')!;
        r.render('moire', {
          ...resolveParams(moire, 'sunset'),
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
