// The ?cli=1 page on the dev server (docs/spec/local.md §9, §12): the function the CLI calls, with fixture signals
// instead of models. Three looks and a compose come out as 1024 x 1024 PNGs that differ from each other, every
// failure is a value of the right kind, and without models the page reports what is missing and downloads nothing.
import { expect, test, type Page } from '@playwright/test';
import { decodePng, type Rgba } from '../lib/png';

type Recipe = Record<string, unknown>;
interface Outcome {
  ok: boolean;
  png?: string;
  recipe?: { a: { look: string; preset: string; params: Record<string, unknown> }; b?: { look: string } };
  subjectFound?: boolean;
  size?: number;
  crop?: number[];
  image?: number[];
  models?: string[];
  backend?: string;
  kind?: string;
  message?: string;
  missing?: { model: string }[];
}
interface Request {
  image: string;
  crop?: number[];
  recipe: Recipe;
  size: number;
}

declare global {
  interface Window {
    depthAtlasRender?: (r: Request) => Promise<Outcome>;
  }
}

const layer = (look: string, preset?: string) => ({ look, ...(preset ? { preset } : {}), params: {} });
const recipe = (look: string, preset?: string): Recipe => ({
  v: 1,
  subject: 'person',
  a: layer(look, preset),
});

/** A small PNG made in the page (the fixture is the photo, so only decoding and the crop use it). */
const photo = (page: Page, w = 96, h = 64) =>
  page.evaluate(
    async ([w, h]) => {
      const c = new OffscreenCanvas(w, h);
      const ctx = c.getContext('2d')!;
      ctx.fillStyle = '#6a8';
      ctx.fillRect(0, 0, w, h);
      const bytes = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
      return btoa(String.fromCharCode(...bytes));
    },
    [w, h],
  );

const call = (page: Page, request: Request) => page.evaluate((r) => window.depthAtlasRender!(r), request);

const ready = async (page: Page, query: string) => {
  await page.goto(`/?cli=1${query}`);
  await expect(page.getByTestId('cli-page')).toHaveAttribute('data-ready', 'true');
};

const decode = (o: Outcome): Rgba => decodePng(Buffer.from(o.png!, 'base64'));

/** Mean absolute difference over RGB, 0..255. */
function diff(a: Rgba, b: Rgba): number {
  let sum = 0;
  for (let i = 0; i < a.data.length; i += 4)
    for (let c = 0; c < 3; c++) sum += Math.abs(a.data[i + c] - b.data[i + c]);
  return sum / ((a.data.length / 4) * 3);
}

test.beforeEach(({ page }) => {
  page.on('pageerror', (e) => expect.soft(e.message, 'page error').toBe(''));
});

test('?cli=1 opens and exposes the render function', async ({ page }) => {
  await ready(page, '');
  expect(await page.evaluate(() => typeof window.depthAtlasRender)).toBe('function');
});

test('three looks and a compose render from fixture a, 1024 x 1024 and different from each other', async ({
  page,
}) => {
  await ready(page, '&fixture=a');
  const image = await photo(page);
  const asked: [string, Recipe][] = [
    ['depth', recipe('depth')],
    ['moire', recipe('moire', 'sunset')],
    ['topo', recipe('topo')],
    ['moire + bands', { ...recipe('moire', 'sunset'), b: layer('bands'), mix: 0.6 }],
  ];
  const results: { name: string; img: Rgba; out: Outcome }[] = [];
  for (const [name, r] of asked) {
    const out = await call(page, { image, recipe: r, size: 1024 });
    expect(out, `${name}: ${out.message}`).toMatchObject({
      ok: true,
      size: 1024,
      backend: 'none',
      image: [96, 64],
    });
    const img = decode(out);
    expect([img.width, img.height], name).toEqual([1024, 1024]);
    results.push({ name, img, out });
  }
  for (const [i, a] of results.entries())
    for (const b of results.slice(i + 1))
      expect(diff(a.img, b.img), `${a.name} vs ${b.name}`).toBeGreaterThan(2);

  // the recipe comes back as drawn: every param resolved, the preset named, B and the blend with their defaults
  const moire = results[1].out;
  expect(moire.recipe!.a).toMatchObject({ look: 'moire', preset: 'sunset' });
  expect(Object.keys(moire.recipe!.a.params).length).toBeGreaterThan(3);
  expect(results[3].out.recipe).toMatchObject({
    b: { look: 'bands' },
    mode: 'chroma',
    where: 'subject',
    mix: 0.6,
  });
  expect(moire.crop).toEqual([16, 0, 64]); // the app's default: the top-centred square of a 96 x 64 image
});

test('the export size and an explicit crop', async ({ page }) => {
  await ready(page, '&fixture=a');
  const image = await photo(page);
  const out = await call(page, { image, crop: [10, 4, 50], recipe: recipe('depth'), size: 460 });
  expect(out).toMatchObject({ ok: true, size: 460, crop: [10, 4, 50] });
  const img = decode(out);
  expect([img.width, img.height]).toEqual([460, 460]);
});

test('a second call on the same page draws again', async ({ page }) => {
  await ready(page, '&fixture=a');
  const image = await photo(page);
  const a = await call(page, { image, recipe: recipe('depth'), size: 512 });
  const b = await call(page, { image, recipe: recipe('depth'), size: 512 });
  expect(a.ok && b.ok).toBe(true);
  expect(diff(decode(a), decode(b))).toBe(0);
});

test('failures are values: image, crop and recipe', async ({ page }) => {
  await ready(page, '&fixture=a');
  const image = await photo(page);
  const garbage = Buffer.from('this is not an image').toString('base64');
  expect(await call(page, { image: garbage, recipe: recipe('depth'), size: 1024 })).toMatchObject({
    ok: false,
    kind: 'image',
    message: expect.stringContaining('could not be read as an image'),
  });
  expect(await call(page, { image, crop: [0, 0, 500], recipe: recipe('depth'), size: 1024 })).toMatchObject({
    ok: false,
    kind: 'args',
    message: 'crop 0,0,500 does not fit the image as decoded (96 x 64)',
  });
  const noMix = { ...recipe('moire'), b: layer('bands') }; // B without a mix has no defined weight
  expect(await call(page, { image, recipe: noMix, size: 1024 })).toMatchObject({
    ok: false,
    kind: 'args',
    message: expect.stringContaining('mix: required'),
  });
});

test('without models the page names what is missing and downloads nothing', async ({ page }) => {
  const hosts = new Set<string>();
  page.on('request', (r) => r.url().startsWith('http') && hosts.add(new URL(r.url()).host));
  await ready(page, '');
  const out = await call(page, { image: await photo(page), recipe: recipe('depth'), size: 1024 });
  expect(out).toMatchObject({ ok: false, kind: 'missing' });
  expect(out.missing!.map((m) => m.model)).toEqual(['da-v2-small', 'modnet']);
  // Hugging Face is where the browser store would download from
  expect([...hosts].filter((h) => !h.startsWith('localhost'))).toEqual([]);
});
