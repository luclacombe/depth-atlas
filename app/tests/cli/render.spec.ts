// The built CLI end to end (docs/spec/local.md §12, the Linux smoke test): `depth-atlas render` serves the local build
// of the app, starts the installed Chrome, opens ?cli=1&fixture=a and draws from the fixture's signals, so it needs
// no models and no GPU (SwiftShader). It runs where local/ is built (`cd local && npm run build:app`); the CI job
// "cli-smoke" sets CLI_SMOKE=1, which turns a missing build into a failure instead of a skip.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from '@playwright/test';
import { decodePng } from '../lib/png';

const LOCAL = resolve(import.meta.dirname, '../../../local');
const CLI = join(LOCAL, 'dist/cli.js');
const APP = join(LOCAL, 'dist/app');
const FIXTURES = resolve(import.meta.dirname, '../../fixtures');
const PHOTO = resolve(import.meta.dirname, '../../../tools/portraits/plain-lindgren.jpg');
const exec = promisify(execFile);

const built = existsSync(CLI) && existsSync(join(APP, 'index.html'));
test.skip(!built && !process.env.CLI_SMOKE, 'local/ is not built: cd local && npm run build:app');
test.describe.configure({ mode: 'serial' });
test.setTimeout(180_000);

let work: string;

test.beforeAll(async () => {
  if (!built) throw new Error('CLI_SMOKE is set but local/ is not built: cd local && npm run build:app');
  work = await mkdtemp(join(tmpdir(), 'depth-atlas-cli-'));
  // the build has no fixtures (they are dev and test files); the page loads /fixtures/a/ from the server's dist
  await cp(join(FIXTURES, 'a'), join(APP, 'fixtures/a'), {
    recursive: true,
    filter: (src) => !src.endsWith('golden'),
  });
});

test.afterAll(async () => {
  await rm(join(APP, 'fixtures'), { recursive: true, force: true });
  await rm(work, { recursive: true, force: true });
});

/** Runs the built CLI; resolves with its exit code and output whatever the code. */
async function cli(args: string[], env: Record<string, string> = {}) {
  const home = join(work, 'home'); // no models in it
  try {
    const r = await exec(process.execPath, [CLI, ...args], {
      env: { ...process.env, DEPTH_ATLAS_HOME: home, ...env },
    });
    return { code: 0, ...r };
  } catch (e) {
    const { code, stdout, stderr } = e as { code: number; stdout: string; stderr: string };
    return { code, stdout, stderr };
  }
}

const fixture = { DEPTH_ATLAS_FIXTURE: 'a' };

/** The shape of `render --json` (local.md §9), field by field. */
function expectRenderDocument(d: Record<string, unknown>, png: string, look: string) {
  expect(Object.keys(d).sort()).toEqual(
    [
      'backend',
      'crop',
      'image',
      'ms',
      'models',
      'png',
      'recipe',
      'schemaVersion',
      'size',
      'subjectFound',
    ].sort(),
  );
  expect(d.schemaVersion).toBe(1);
  expect(d.png).toBe(png);
  expect(d.size).toBe(1024);
  expect(typeof d.subjectFound).toBe('boolean');
  expect(d.backend).toBe('none'); // fixture signals: no model backend
  expect(Number.isInteger(d.ms) && (d.ms as number) >= 0).toBe(true);
  for (const k of ['crop', 'image'] as const) {
    const v = d[k] as unknown[];
    expect(v.length).toBe(k === 'crop' ? 3 : 2);
    expect(v.every((n) => Number.isInteger(n) && (n as number) >= 0)).toBe(true);
  }
  expect((d.models as unknown[]).every((m) => typeof m === 'string')).toBe(true);
  const recipe = d.recipe as {
    v: number;
    subject: string;
    a: { look: string; preset: string; params: object };
  };
  expect(recipe).toMatchObject({ v: 1, subject: 'person', a: { look } });
  expect(typeof recipe.a.preset).toBe('string');
  expect(Object.keys(recipe.a.params).length).toBeGreaterThan(0);
}

test('renders three looks from the fixture signals: 1024 x 1024, different, JSON as specified', async () => {
  const looks = [['depth'], ['moire', '--preset', 'sunset'], ['topo']];
  const images: { look: string; data: Uint8Array }[] = [];
  let recipe: unknown;
  for (const [look, ...rest] of looks) {
    const png = join(work, `${look}.png`);
    const r = await cli(['render', PHOTO, '-o', png, '--look', look, ...rest, '--json'], fixture);
    expect(r.code, r.stderr).toBe(0);
    const d = JSON.parse(r.stdout); // exactly one document: anything else fails to parse
    expectRenderDocument(d, png, look);
    for (const line of r.stderr.trim().split('\n'))
      expect(() => JSON.parse(line), `stderr line: ${line}`).not.toThrow();
    const img = decodePng(await readFile(png));
    expect([img.width, img.height], look).toEqual([1024, 1024]);
    images.push({ look, data: img.data });
    if (look === 'moire') recipe = d.recipe;
  }
  for (const [i, a] of images.entries())
    for (const b of images.slice(i + 1)) {
      let sum = 0;
      for (let k = 0; k < a.data.length; k += 4)
        sum += Math.abs(a.data[k] - b.data[k]) + Math.abs(a.data[k + 1] - b.data[k + 1]);
      expect(sum / (a.data.length / 4) / 2, `${a.look} vs ${b.look}`).toBeGreaterThan(2);
    }

  // what --json prints is what --recipe takes: the same image again
  const file = join(work, 'recipe.json');
  await writeFile(file, JSON.stringify(recipe));
  const again = join(work, 'again.png');
  const r = await cli(['render', PHOTO, '-o', again, '--recipe', file], fixture);
  expect(r.code, r.stderr).toBe(0);
  expect((await readFile(again)).equals(await readFile(join(work, 'moire.png')))).toBe(true);
});

test('exit codes: 2 bad value (no browser needed), 5 unreadable image, 3 models not installed', async () => {
  const out = join(work, 'never.png');
  const bad = await cli(['render', PHOTO, '-o', out, '--look', 'moire', '--set', 'lambda=1000']);
  expect(bad.code).toBe(2);
  expect(bad.stderr).toMatch(/lambda: 1000 is out of range .*nearest valid value/);

  const notes = join(work, 'notes.txt');
  await writeFile(notes, 'not an image');
  expect((await cli(['render', notes, '-o', out], fixture)).code).toBe(5);
  expect((await cli(['render', join(work, 'missing.jpg'), '-o', out], fixture)).code).toBe(5);

  // no fixture: the page asks the engine, finds the models absent and the CLI says how to install them
  const missing = await cli(['render', PHOTO, '-o', out, '--json']);
  expect(missing.code, missing.stderr).toBe(3);
  const message = (JSON.parse(missing.stdout) as { error: { code: number; message: string } }).error.message;
  expect(message).toContain('depth-atlas models pull da-v2-small');
  expect(message).toContain('depth-atlas models pull modnet');
  expect(existsSync(out)).toBe(false);
});

test('a compose code renders, and a recipe with a bad value exits 2 naming it', async () => {
  const code = Buffer.from('e=moire&p=e30&pr=sunset&e2=bands&p2=e30&mix=0.7').toString('base64url');
  const png = join(work, 'compose.png');
  const ok = await cli(['render', PHOTO, '-o', png, '--recipe', code, '--json'], fixture);
  expect(ok.code, ok.stderr).toBe(0);
  expect(JSON.parse(ok.stdout).recipe).toMatchObject({
    b: { look: 'bands' },
    mode: 'chroma',
    where: 'subject',
    mix: 0.7,
  });

  const bad = await cli([
    'render',
    PHOTO,
    '-o',
    png,
    '--recipe',
    JSON.stringify({ v: 1, a: { look: 'moire', params: { lambda: 99 } } }),
  ]);
  expect(bad.code).toBe(2);
  expect(bad.stderr).toContain('a.params.lambda');
  const both = await cli(['render', PHOTO, '-o', png, '--recipe', code, '--look', 'moire']);
  expect(both.code).toBe(2);
});
