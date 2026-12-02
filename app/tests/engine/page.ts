// The ?dev=looks page for the engine tests: waiting for a drawn look, canvas shots, and the page's test hook
// (window.__looksDev, src/dev/LooksDev.tsx; typed here because this project does not compile src/).
import { expect, type Page } from '@playwright/test';
import { decodePng, type Rgba } from '../lib/png';

type Layer = { look: string; params: Record<string, unknown> };
type Blend = { mode: string; where: string; mix: number };
export interface EngineHandle {
  prepare(look: string, onProgress: (p: unknown) => void): Promise<void>;
  render(look: string, params: Record<string, unknown>): void;
  render2(a: Layer, b: Layer, blend: Blend): void;
  renderField(view: string): boolean;
  fieldViews(): string[];
}
declare global {
  interface Window {
    __looksDev?: {
      readonly engine: EngineHandle | undefined;
      requireFields(look: string, groups: string[]): void;
      png(layer?: 'a' | 'b'): Promise<string>;
    };
  }
}

/** Waits until the page has drawn `look`, failing early with the page's message if it shows an error. */
export async function drawn(page: Page, look: string) {
  const status = page.getByTestId('status');
  await expect(status).toHaveAttribute('data-state', /ready|error/, { timeout: 30_000 });
  await expect(status, await status.innerText()).toHaveAttribute('data-state', 'ready');
  await expect(status).toHaveAttribute('data-look', look);
}

export const shot = async (page: Page) => decodePng(await page.locator('canvas').first().screenshot());

/** Mean absolute difference over RGB, 0..255. */
export function diff(a: Rgba, b: Rgba): number {
  expect([a.width, a.height], 'same canvas size').toEqual([b.width, b.height]);
  let sum = 0;
  for (let i = 0; i < a.data.length; i += 4)
    for (let c = 0; c < 3; c++) sum += Math.abs(a.data[i + c] - b.data[i + c]);
  return sum / ((a.data.length / 4) * 3);
}

/** toBitmap(1024, layer) of the page's engine: C of the last render, or A or B after a render2. */
export async function bitmap(page: Page, layer?: 'a' | 'b'): Promise<Rgba> {
  const b64 = await page.evaluate((l) => window.__looksDev!.png(l), layer);
  return decodePng(Buffer.from(b64, 'base64'));
}
