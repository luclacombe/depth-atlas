// `render` in-process (main.ts `run`) with a fake browser: argument checks (exit 2, before any browser starts), how
// the page's outcomes map to exit codes, and the output. The real page and engine are covered by
// app/tests/cli/ (the Linux smoke test) and by hand with real models (see the PR).
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser } from 'playwright-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RenderOutcome, RenderRequest } from '@/cli-protocol';
import type { Param } from '@/core/effects';
import { encodeCode, encodeHash, parseRecipe, resolveRecipe, type Recipe } from '@/core/recipe';
import { LOOKS } from '@/effects/meta';
import { EXIT, run } from '../src/main';
import { captureIo, fakeDist, tempDir } from './helpers';

const PNG = Buffer.from('not really a png, the CLI only writes the bytes');
const OK = (over: Partial<Extract<RenderOutcome, { ok: true }>> = {}): RenderOutcome => ({
  ok: true,
  png: PNG.toString('base64'),
  recipe: { v: 1, subject: 'person', a: { look: 'depth', preset: 'sunset', params: {} } },
  subjectFound: true,
  size: 1024,
  crop: [0, 0, 100],
  image: [100, 150],
  models: ['da-v2-small', 'modnet'],
  backend: 'wasm',
  ms: 1234,
  ...over,
});

let tmp: Awaited<ReturnType<typeof tempDir>>;
let photo: string;
let out: string;
beforeEach(async () => {
  tmp = await tempDir();
  photo = join(tmp.dir, 'photo.jpg');
  out = join(tmp.dir, 'out', 'result.png');
  await writeFile(photo, 'pretend this is a JPEG');
});
afterEach(() => tmp.cleanup());

/** What the fake page was asked, and what it answers. */
function session(answer: RenderOutcome | Error, opts: { crash?: boolean; progress?: unknown[] } = {}) {
  const log = {
    channels: [] as (string | undefined)[],
    urls: [] as string[],
    requests: [] as RenderRequest[],
  };
  let onCrash: () => void = () => {};
  let progress: (p: unknown) => void = () => {};
  const page = {
    on: (event: string, cb: () => void) => void (event === 'crash' && (onCrash = cb)),
    exposeFunction: async (_name: string, fn: (p: unknown) => void) => void (progress = fn),
    goto: async (url: string) => void log.urls.push(url),
    waitForSelector: async () => {},
    evaluate: async (_fn: unknown, req: RenderRequest) => {
      log.requests.push(req);
      for (const p of opts.progress ?? []) progress(p);
      if (opts.crash) onCrash();
      if (answer instanceof Error) throw answer;
      return answer;
    },
  };
  const browser = { newPage: async () => page, close: async () => {} } as unknown as Browser;
  return {
    ...log,
    launch: async (channel: string | undefined) => {
      log.channels.push(channel);
      return browser;
    },
  };
}

async function render(argv: string[], s: ReturnType<typeof session>, env: Record<string, string> = {}) {
  const { io, out: captured } = captureIo(
    { DEPTH_ATLAS_HOME: join(tmp.dir, 'home'), ...env },
    { dist: await fakeDist(tmp.dir), launchBrowser: s.launch },
  );
  const code = await run(['render', ...argv], io);
  return { code, ...captured };
}

/** stdout must be exactly one JSON document. */
const doc = (stdout: string) => JSON.parse(stdout) as Record<string, unknown>;

describe('exit 2: arguments are checked before any browser starts', () => {
  const number = LOOKS.flatMap((l) => l.params.map((p) => [l, p] as const)).find(
    (x): x is readonly [(typeof LOOKS)[number], Extract<Param, { kind: 'number' }>] => x[1].kind === 'number',
  )!;
  const [look, param] = number;

  it.each([
    [['--look', 'nope'], /unknown look nope; one of: .*moire/],
    [['--look', 'moire', '--preset', 'nope'], /unknown preset nope of moire; one of: sunset/],
    [['--look', look.id, '--set', `${param.id}=${param.max + 1}`], /out of range .*nearest valid value/],
    [['--look', look.id, '--set', `${param.id}=abc`], /expected a number in /],
    [['--look', look.id, '--set', 'nope=1'], /nope: unknown param of .*known: /],
    [['--look', look.id, '--set', 'novalue'], /--set takes <param>=<value>/],
    [['--look', look.id, '--params-json', `{"${param.id}": ${param.min - 1}}`], /out of range/],
    [['--look', look.id, '--params-json', '[1]'], /must be a JSON object/],
    [['--look', look.id, '--params-json', '{oops'], /not valid JSON/],
    [['--subject', 'sky'], /--subject must be one of person, scene, object/],
    [['--crop', '1,2'], /--crop takes x,y,size/],
    [['--crop', '1,2,0'], /size must be at least 1/],
    [['--size', '300'], /--size must be one of 1024, 512, 460/],
    [['--recipe', 'x.json'], /--recipe: no such file x.json/],
    [['--recipe', '{"v":1}'], /invalid recipe/],
    [
      ['--recipe', '{"v":1,"a":{"look":"moire"}}', '--look', 'moire', '--subject', 'scene'],
      /replaces --look, --subject/,
    ],
  ])('%j', async (argv, message) => {
    const s = session(OK());
    const r = await render([photo, '-o', out, ...argv], s);
    expect(r.code).toBe(EXIT.args);
    expect(r.stderr).toMatch(message);
    expect(s.channels).toEqual([]); // no browser
    expect(s.requests).toEqual([]);
  });

  it('names the bad value and the nearest valid one, with --json as one document', async () => {
    const r = await render(
      [photo, '-o', out, '--look', look.id, '--set', `${param.id}=${param.max + 1}`, '--json'],
      session(OK()),
    );
    expect(r.code).toBe(EXIT.args);
    expect(doc(r.stdout)).toEqual({
      schemaVersion: 1,
      error: { code: 2, message: expect.stringContaining(`nearest valid value ${param.max}`) },
    });
  });

  it('needs an output path', async () => {
    const r = await render([photo, '--look', look.id], session(OK()));
    expect(r.code).toBe(EXIT.args);
    expect(r.stderr).toMatch(/needs -o/);
  });

  it('a recipe with a bad value names it (compose included)', async () => {
    const bad: Recipe = {
      v: 1,
      subject: 'person',
      a: { look: look.id, params: {} },
      b: { look: look.id, params: {} },
      mix: 0.5,
    };
    const json = JSON.stringify({
      ...bad,
      mix: 2,
      b: { look: look.id, params: { [param.id]: param.max + 1 } },
    });
    const r = await render([photo, '-o', out, '--recipe', json], session(OK()));
    expect(r.code).toBe(EXIT.args);
    expect(r.stderr).toContain(`b.params.${param.id}:`);
    expect(r.stderr).toContain('mix: expected a number in 0..1, got 2');
  });
});

describe('what the page is asked', () => {
  it('flags build a one-layer recipe: defaults, then preset, then --set over --params-json', async () => {
    const look = LOOKS.find((l) => l.presets.length > 1 && l.params.some((q) => q.kind === 'number'))!;
    const param = look.params.find((q): q is Extract<Param, { kind: 'number' }> => q.kind === 'number')!;
    const preset = look.presets[1].id;
    const s = session(OK());
    const argv = [
      '--look',
      look.id,
      '--preset',
      preset,
      '--subject',
      'scene',
      '--crop',
      '1,2,3',
      '--size',
      '512',
    ];
    argv.push(
      '--params-json',
      JSON.stringify({ [param.id]: param.min }),
      '--set',
      `${param.id}=${param.max}`,
    );
    const r = await render([photo, '-o', out, ...argv], s);
    expect(r.code).toBe(EXIT.ok);
    expect(s.requests).toHaveLength(1);
    const req = s.requests[0];
    expect(req).toMatchObject({
      crop: [1, 2, 3],
      size: 512,
      image: Buffer.from('pretend this is a JPEG').toString('base64'),
    });
    expect(req.recipe).toMatchObject({ v: 1, subject: 'scene', a: { look: look.id, preset } });
    expect(resolveRecipe(req.recipe).a.params[param.id]).toBe(param.max);
    expect(s.urls[0]).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?cli=1$/);
  });

  it('--recipe takes a file, a code or a link, parsed by the app codec', async () => {
    const recipe = parseRecipe(
      '{"v":1,"subject":"scene","a":{"look":"moire","preset":"sunset","params":{}},"b":{"look":"bands","params":{}},"mix":0.5}',
    );
    const file = join(tmp.dir, 'recipe.json');
    await writeFile(file, JSON.stringify(recipe));
    for (const arg of [file, encodeCode(recipe), `https://example.org/depth-atlas/#${encodeHash(recipe)}`]) {
      const s = session(OK());
      expect((await render([photo, '-o', out, '--recipe', arg], s)).code, arg).toBe(EXIT.ok);
      expect(s.requests[0].recipe).toEqual(recipe);
    }
  });

  it('DEPTH_ATLAS_FIXTURE selects the fixture page (the smoke test)', async () => {
    const s = session(OK());
    await render([photo, '-o', out], s, { DEPTH_ATLAS_FIXTURE: 'a' });
    expect(s.urls[0]).toMatch(/\?cli=1&fixture=a$/);
  });
});

describe('output', () => {
  it('writes the PNG (making the folder) and prints one JSON document without the image bytes', async () => {
    const s = session(OK(), {
      progress: [
        { stage: 'backend', backend: 'wasm' },
        { stage: 'backend', backend: 'wasm' },
        { stage: 'depth', done: false },
        { stage: 'depth', done: true },
      ],
    });
    const r = await render([photo, '-o', out, '--json'], s);
    expect(r.code).toBe(EXIT.ok);
    expect(await readFile(out)).toEqual(PNG);
    const d = doc(r.stdout);
    expect(d).toEqual({
      schemaVersion: 1,
      png: out,
      ...(({ png: _png, ok: _ok, ...rest }) => rest)(OK() as Extract<RenderOutcome, { ok: true }>),
    });
    // progress is JSON lines on stderr, the repeated backend report once
    const lines = r.stderr
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { stage: string });
    expect(lines.map((l) => l.stage)).toEqual(['backend', 'depth']);
  });

  it('prints one line without --json, and says when no subject was found', async () => {
    const r = await render([photo, '-o', out], session(OK({ subjectFound: false })));
    expect(r.code).toBe(EXIT.ok);
    expect(r.stdout).toBe(`${out}: 1024 px, depth (sunset), wasm, 1.2 s\n`);
    expect(r.stderr).toContain('no subject found');
  });

  it('an unexpected failure of the page is exit 1 and writes nothing', async () => {
    const r = await render([photo, '-o', out], session(new Error('boom')));
    expect(r.code).toBe(EXIT.other);
    expect(existsSync(out)).toBe(false);
  });
});

describe('exit codes of what the page reports', () => {
  it('3: a missing model names `models pull <id>`', async () => {
    const missing = [
      { model: 'da-v2-small', label: 'Depth Anything V2 Small', bytes: 74_000_000 },
      { model: 'modnet', label: 'MODNet', bytes: 13_000_000 },
    ];
    const r = await render(
      [photo, '-o', out, '--json'],
      session({ ok: false, kind: 'missing', message: 'x', missing }),
    );
    expect(r.code).toBe(EXIT.notInstalled);
    const message = (doc(r.stdout).error as { message: string }).message;
    expect(message).toContain('depth-atlas models pull da-v2-small');
    expect(message).toContain('depth-atlas models pull modnet');
    expect(existsSync(out)).toBe(false);
  });

  it.each([
    ['image', EXIT.image],
    ['args', EXIT.args],
    ['memory', EXIT.memory],
    ['other', EXIT.other],
  ] as const)('%s -> %i', async (kind, code) => {
    const r = await render(
      [photo, '-o', out],
      session({ ok: false, kind, message: `the page says ${kind}` }),
    );
    expect(r.code).toBe(code);
    expect(r.stderr).toContain(`the page says ${kind}`);
  });

  it('7: a browser tab that crashes mid-render counts as out of memory', async () => {
    const r = await render([photo, '-o', out], session(new Error('Target crashed'), { crash: true }));
    expect(r.code).toBe(EXIT.memory);
    expect(r.stderr).toMatch(/out of memory/);
  });

  it('5: an unreadable or empty file, before any browser starts', async () => {
    const s = session(OK());
    const missing = await render([join(tmp.dir, 'nope.jpg'), '-o', out], s);
    expect(missing.code).toBe(EXIT.image);
    expect(missing.stderr).toMatch(/cannot read .*nope\.jpg/);
    await writeFile(join(tmp.dir, 'empty.jpg'), '');
    const empty = await render([join(tmp.dir, 'empty.jpg'), '-o', out], s);
    expect(empty.code).toBe(EXIT.image);
    expect(s.channels).toEqual([]);
  });
});

describe('the browser', () => {
  const notFound = (channel?: string) =>
    new Error(
      `browserType.launch: Chromium distribution '${channel}' is not found at /x\nRun "npx playwright install ${channel}"`,
    );

  async function renderWith(
    launchBrowser: (channel: string | undefined, args: string[]) => Promise<Browser>,
    env = {},
  ) {
    const { io, out: captured } = captureIo(
      { DEPTH_ATLAS_HOME: join(tmp.dir, 'home'), ...env },
      { dist: await fakeDist(tmp.dir), launchBrowser },
    );
    await mkdir(tmp.dir, { recursive: true });
    return { code: await run(['render', photo, '-o', out], io), ...captured };
  }

  it('6: no Chrome, Edge or headless shell prints the one install command', async () => {
    const tried: (string | undefined)[] = [];
    const r = await renderWith(async (channel) => {
      tried.push(channel);
      throw notFound(channel);
    });
    expect(r.code).toBe(EXIT.browser);
    expect(tried).toEqual(['chrome', 'msedge', undefined]);
    expect(r.stderr).toMatch(/install chromium-headless-shell/);
    expect(r.stderr).toMatch(/node ".*playwright-core.*cli\.js" install/);
  });

  it('6: a browser that is there but fails to start shows why', async () => {
    const r = await renderWith(async (channel) => {
      throw channel === 'chrome'
        ? new Error('Running as root without --no-sandbox is not supported')
        : notFound(channel);
    });
    expect(r.code).toBe(EXIT.browser);
    expect(r.stderr).toContain('Running as root without --no-sandbox');
  });

  it('falls back to Edge, passes the flags and DEPTH_ATLAS_BROWSER_ARGS', async () => {
    const s = session(OK());
    const seen: string[][] = [];
    const r = await renderWith(
      async (channel, args) => {
        seen.push(args);
        if (channel === 'chrome') throw notFound(channel);
        return s.launch(channel);
      },
      { DEPTH_ATLAS_BROWSER_ARGS: '--no-sandbox  --foo' },
    );
    expect(r.code).toBe(EXIT.ok);
    expect(s.channels).toEqual(['msedge']);
    expect(seen[1]).toEqual(['--enable-unsafe-swiftshader', '--no-sandbox', '--foo']);
  });
});

describe('help', () => {
  it('render --help documents the options and the exit codes', async () => {
    const { io, out: captured } = captureIo({});
    expect(await run(['render', '--help'], io)).toBe(EXIT.ok);
    for (const flag of [
      '-o <out.png>',
      '--look',
      '--preset',
      '--set',
      '--params-json',
      '--subject',
      '--recipe',
      '--crop',
      '--size',
    ])
      expect(captured.stdout).toContain(flag);
    expect(captured.stdout).toContain('7  out of memory (render)');
  });
});
