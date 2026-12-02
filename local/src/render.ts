// `render` (docs/spec/local.md §9): a photo and a recipe in, the PNG the web app would export out. Arguments are
// checked here, strictly and before any browser starts (exit 2 names the bad value and the nearest valid one); then
// the local server serves the app build, headless Chrome opens its ?cli=1 page (app/src/cli-page.tsx) and the page
// draws with the real engine. Never downloads a model (exit 3 names `models pull <id>`), never prompts.
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import type { Browser } from 'playwright-core';
import type { RenderOutcome, RenderRequest } from '@/cli-protocol';
import { SUBJECT_MODES, type SubjectMode } from '@/core/engine';
import type { LookInfo } from '@/core/effects';
import { checkParams, validateParams } from '@/core/params';
import { RecipeInvalid, parseRecipe, recipeLayer, type Recipe } from '@/core/recipe';
import { LOOKS } from '@/effects/meta';
import { CliError, EXIT, type Ctx } from './context';
import { startServer } from './server';
import type { DiskStore } from './store';

export const RENDER_USAGE =
  'render <image> -o <out.png> [--look <id>] [--preset <id>] [--set <param>=<value> ...] [--params-json <json>]\n' +
  '      [--subject person|scene|object] | [--recipe <file | link | code>]\n' +
  '      [--crop x,y,size] [--size 1024|512|460] [--json]';

export const RENDER_SUMMARY =
  `Draw a photo with a look (default ${LOOKS[0].id}) or a recipe and write a PNG, the image the app exports.\n` +
  '      Needs Chrome or Edge and the models installed; never downloads (exit 3 names `models pull <id>`).\n' +
  '      --set and --params-json are checked strictly: out of range or off the step grid exits 2 with the nearest\n' +
  '      valid value. --recipe (a JSON file, an app link or the panel code) replaces --look, --preset, --set,\n' +
  '      --params-json and --subject. --crop is in pixels of the photo as the app decodes it (long side at most\n' +
  "      2048; the JSON says how big that is); without it, the app's top-centred square.";

export const RENDER_OPTIONS = {
  output: { type: 'string', short: 'o' },
  look: { type: 'string' },
  preset: { type: 'string' },
  set: { type: 'string', multiple: true },
  'params-json': { type: 'string' },
  subject: { type: 'string' },
  recipe: { type: 'string' },
  crop: { type: 'string' },
  size: { type: 'string' },
} as const;

export interface RenderValues {
  output?: string;
  look?: string;
  preset?: string;
  set?: string[];
  'params-json'?: string;
  subject?: string;
  recipe?: string;
  crop?: string;
  size?: string;
}

const EXPORT_SIZES = [1024, 512, 460];
/** The flags that build a one-layer recipe, which --recipe replaces. */
const RECIPE_FLAGS = ['look', 'preset', 'set', 'params-json', 'subject'] as const;

const args = (message: string) => new CliError(EXIT.args, message);
const bullets = (lines: string[]) => lines.map((l) => `- ${l}`).join('\n');

// ---- arguments ----

/** One --set value as the param's kind wants it; anything that does not fit stays text, for checkParams to report. */
function setValue(info: LookInfo, key: string, raw: string): unknown {
  const kind = info.params.find((p) => p.id === key)?.kind;
  if (kind === 'number') return raw.trim() !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw;
  if (kind === 'boolean') return raw === 'true' ? true : raw === 'false' ? false : raw;
  return raw;
}

function paramsFromFlags(info: LookInfo, v: RenderValues): Record<string, unknown> {
  let params: Record<string, unknown> = {};
  if (v['params-json'] !== undefined) {
    let given: unknown;
    try {
      given = JSON.parse(v['params-json']);
    } catch {
      throw args('--params-json is not valid JSON');
    }
    if (typeof given !== 'object' || given === null || Array.isArray(given))
      throw args('--params-json must be a JSON object of param values');
    params = given as Record<string, unknown>;
  }
  for (const pair of v.set ?? []) {
    const at = pair.indexOf('=');
    if (at < 1) throw args(`--set takes <param>=<value>, got ${JSON.stringify(pair)}`);
    const key = pair.slice(0, at);
    params[key] = setValue(info, key, pair.slice(at + 1)); // --set wins over --params-json
  }
  return params;
}

function recipeFromFlags(v: RenderValues): Recipe {
  const id = v.look ?? LOOKS[0].id;
  const info = LOOKS.find((l) => l.id === id);
  if (!info) throw args(`unknown look ${id}; one of: ${LOOKS.map((l) => l.id).join(', ')}`);
  if (v.preset !== undefined && !info.presets.some((p) => p.id === v.preset))
    throw args(`unknown preset ${v.preset} of ${id}; one of: ${info.presets.map((p) => p.id).join(', ')}`);
  const subject = v.subject ?? 'person';
  if (!SUBJECT_MODES.includes(subject as SubjectMode))
    throw args(`--subject must be one of ${SUBJECT_MODES.join(', ')}, got ${v.subject}`);
  const params = paramsFromFlags(info, v);
  const problems = checkParams(info, params);
  if (problems.length) throw args(`invalid params for ${id}:\n${bullets(problems.map((p) => p.message))}`);
  return {
    v: 1,
    subject: subject as SubjectMode,
    a: recipeLayer(info.id, validateParams(info, params), v.preset),
  };
}

/** --recipe: a file's contents if the argument names a file, otherwise the argument is the recipe (link, code, JSON). */
async function recipeFromArg(arg: string): Promise<Recipe> {
  const isFile = await stat(arg).then(
    (s) => s.isFile(),
    () => false,
  );
  if (!isFile && /\.json$/i.test(arg)) throw args(`--recipe: no such file ${arg}`);
  try {
    return parseRecipe(isFile ? await readFile(arg, 'utf8') : arg);
  } catch (e) {
    if (e instanceof RecipeInvalid) throw args(e.message);
    throw e;
  }
}

async function recipeFromValues(v: RenderValues): Promise<Recipe> {
  if (v.recipe === undefined) return recipeFromFlags(v);
  const clash = RECIPE_FLAGS.filter((k) => v[k] !== undefined);
  if (clash.length)
    throw args(`--recipe replaces ${clash.map((k) => `--${k}`).join(', ')}: use one or the other`);
  return recipeFromArg(v.recipe);
}

function cropFrom(text: string | undefined): RenderRequest['crop'] {
  if (text === undefined) return undefined;
  if (!/^\d+,\d+,\d+$/.test(text))
    throw args(`--crop takes x,y,size in whole pixels, got ${JSON.stringify(text)}`);
  const [x, y, size] = text.split(',').map(Number);
  if (size < 1) throw args('--crop size must be at least 1');
  return [x, y, size];
}

function sizeFrom(text: string | undefined): number {
  if (text === undefined) return EXPORT_SIZES[0];
  if (!EXPORT_SIZES.includes(Number(text)))
    throw args(`--size must be one of ${EXPORT_SIZES.join(', ')}, got ${text}`);
  return Number(text);
}

// ---- the browser ----

/**
 * Installed Chrome, then Edge, then Playwright's own headless shell if the user installed it; never downloads one.
 * SwiftShader is allowed as a fallback (Chrome 137+ needs the flag), so a machine with no GPU renders on the CPU.
 */
async function openBrowser(ctx: Ctx): Promise<Browser> {
  const launch =
    ctx.io.launchBrowser ??
    (async (channel, args) =>
      (await import('playwright-core')).chromium.launch({ channel, headless: true, args }));
  // Not --enable-unsafe-webgpu: it would also offer a software WebGPU adapter on a machine with no GPU, which runs
  // the models about 15 times slower than the WASM backend they fall back to without an adapter (measured, PR).
  const flags = ['--enable-unsafe-swiftshader'];
  const extra = (ctx.io.env.DEPTH_ATLAS_BROWSER_ARGS ?? '').split(/\s+/).filter(Boolean);
  const errors: Error[] = [];
  for (const channel of ['chrome', 'msedge', undefined]) {
    try {
      return await launch(channel, [...flags, ...extra]);
    } catch (e) {
      errors.push(e as Error);
    }
  }
  // "not found" is the expected failure; anything else (a sandbox error, say) is what the user must see
  const real = errors.find((e) => !/is not found|doesn't exist/.test(e.message));
  const cli = join(dirname(createRequire(import.meta.url).resolve('playwright-core/package.json')), 'cli.js');
  throw new CliError(
    EXIT.browser,
    `${real ? real.message.split('\n')[0] : 'no Chrome, Edge or Playwright headless shell found'}.\n` +
      `Install Chrome or Edge, or Playwright's headless shell (206 MB, once):\n  node "${cli}" install chromium-headless-shell`,
  );
}

/** What a failed outcome of the page means for the CLI. */
function failed(out: Extract<RenderOutcome, { ok: false }>): CliError {
  switch (out.kind) {
    case 'args':
      return args(out.message);
    case 'image':
      return new CliError(EXIT.image, out.message);
    case 'memory':
      return new CliError(EXIT.memory, `out of memory: ${out.message}`);
    case 'missing': {
      const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;
      const models = out.missing ?? [];
      const lines = models.map((m) => `  depth-atlas models pull ${m.model}   (${m.label}, ${mb(m.bytes)})`);
      return new CliError(
        EXIT.notInstalled,
        `this render needs models that are not installed; install them with:\n${lines.join('\n')}`,
      );
    }
    default:
      return new CliError(EXIT.other, out.message);
  }
}

/** Progress from the page as log lines on stderr: one per finished model run or field group. */
function progress(ctx: Ctx) {
  let backend: string | undefined;
  return (p: { stage: string; done?: boolean; group?: string; backend?: string }) => {
    if (p.stage === 'backend') {
      if (p.backend !== backend) ctx.log({ event: 'progress', ...p, message: `backend ${p.backend}` });
      backend = p.backend; // each worker reports its own start
    } else if (p.done)
      ctx.log({
        event: 'progress',
        ...p,
        message: p.group ? `${p.stage} ${p.group} done` : `${p.stage} done`,
      });
  };
}

/** The page's answer for this image and recipe, with the server and the browser closed afterwards. */
async function draw(ctx: Ctx, store: DiskStore, req: RenderRequest): Promise<RenderOutcome> {
  const server = await startServer({
    port: 0,
    dist: ctx.io.dist,
    store,
    log: (line) => ctx.log({ event: 'server', message: line }),
  }).catch((e: Error) => {
    throw new CliError(EXIT.other, `render: ${e.message}`);
  });
  let browser: Browser | undefined;
  try {
    browser = await openBrowser(ctx);
    const page = await browser.newPage();
    let crashed = false;
    page.on('crash', () => (crashed = true));
    page.on('pageerror', (e) => ctx.log({ event: 'browser', message: `page error: ${e.message}` }));
    page.on('console', (m) => m.type() === 'error' && ctx.log({ event: 'browser', message: m.text() }));
    await page.exposeFunction('depthAtlasProgress', progress(ctx));
    // DEPTH_ATLAS_FIXTURE: the smoke test's way to draw from a fixture's signals when no models exist
    const fixture = ctx.io.env.DEPTH_ATLAS_FIXTURE;
    await page.goto(`${server.url}?cli=1${fixture ? `&fixture=${encodeURIComponent(fixture)}` : ''}`);
    await page.waitForSelector('[data-testid="cli-page"][data-ready="true"]', { timeout: 30_000 });
    try {
      return await page.evaluate(
        (r) =>
          (
            window as unknown as { depthAtlasRender(r: RenderRequest): Promise<RenderOutcome> }
          ).depthAtlasRender(r),
        req,
      );
    } catch (e) {
      // a tab that dies mid-render has almost always run out of memory
      if (crashed) throw new CliError(EXIT.memory, 'out of memory: the browser tab crashed while drawing');
      throw e;
    }
  } finally {
    await browser?.close().catch(() => {});
    await server.close();
  }
}

export async function render(ctx: Ctx, image: string, v: RenderValues, store: DiskStore): Promise<void> {
  if (v.output === undefined) throw args('render needs -o <out.png>');
  const recipe = await recipeFromValues(v);
  const crop = cropFrom(v.crop);
  const size = sizeFrom(v.size);
  const bytes = await readFile(image).catch((e: Error) => {
    throw new CliError(EXIT.image, `cannot read ${image}: ${e.message}`);
  });
  if (bytes.length === 0) throw new CliError(EXIT.image, `${image} is empty`);

  const out = await draw(ctx, store, { image: bytes.toString('base64'), crop, recipe, size });
  if (!out.ok) throw failed(out);

  const png = resolve(v.output);
  await mkdir(dirname(png), { recursive: true });
  await writeFile(png, Buffer.from(out.png, 'base64'));
  if (!out.subjectFound) ctx.log({ message: 'no subject found: the whole frame was treated as the subject' });
  const { png: _bytes, ok: _ok, ...rest } = out;
  if (ctx.json) return ctx.out({ schemaVersion: 1, png, ...rest });
  const looks = [out.recipe.a, out.recipe.b]
    .filter((l) => l !== undefined)
    .map((l) => `${l.look} (${l.preset})`);
  ctx.io.stdout(
    `${png}: ${out.size} px, ${looks.join(' + ')}, ${out.backend}, ${(out.ms / 1000).toFixed(1)} s\n`,
  );
}
