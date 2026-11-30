// Typed access to the ?parity=1 page API (src/dev/Parity.tsx, repeated here because the test project does not
// compile src/). tests/lib/window.d.ts types only the original three methods; call the rest through invoke().
import type { Page } from '@playwright/test';

export interface PerfResult {
  effect: string;
  preset: string;
  firstMs: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  iters: number;
}

export interface ParityApi {
  render(
    fixture: string,
    effect: string,
    preset: string,
    overrides?: Record<string, unknown>,
  ): Promise<string>;
  draw(fixture: string, effect: string, preset: string, overrides?: Record<string, unknown>): Promise<void>;
  exportPNG(): Promise<string>;
  coordinate(axis: 'x' | 'y'): Promise<string>;
  renderMs(): number | undefined;
  loseContext(): Promise<void>;
  restoreContext(): Promise<void>;
  perf(fixture: string, looks: { effect: string; preset: string }[], iters: number): Promise<PerfResult[]>;
  gpu(): string;
  stats(): { deriveMs?: number; uploadMs?: number; subjectFallback?: boolean; backgroundFallback?: boolean };
}

export async function openParity(page: Page) {
  await page.goto('/?parity=1');
  await page.waitForFunction(() => !!window.__parity);
}

/** Calls window.__parity[method](...args) in the page. */
export function invoke<K extends keyof ParityApi>(
  page: Page,
  method: K,
  ...args: Parameters<ParityApi[K]>
): Promise<Awaited<ReturnType<ParityApi[K]>>> {
  return page.evaluate(
    ([m, a]) => (window.__parity as unknown as Record<string, (...x: unknown[]) => unknown>)[m](...a),
    [method, args] as const,
  ) as Promise<Awaited<ReturnType<ParityApi[K]>>>;
}

/** Every preset of every effect, in tab order (src/effects/meta.ts; 16 in v0). */
export const ALL_PRESETS: { effect: string; preset: string }[] = [
  ...['sunset', 'subject', 'raw'].map((preset) => ({ effect: 'depth', preset })),
  ...['sunset', 'mono', 'accent', 'radial', 'rgb', 'dots', 'woven'].map((preset) => ({
    effect: 'moire',
    preset,
  })),
  ...['muted', 'butter_brick', 'sunset_cycle', 'coral'].map((preset) => ({ effect: 'bands', preset })),
  ...['mono', 'accent'].map((preset) => ({ effect: 'topo', preset })),
];
