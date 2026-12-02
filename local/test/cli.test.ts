// The CLI in-process (main.ts `run`): help and looks from LOOKS, every exit code P1 can produce, and --json keeping
// stdout to one document. Exit codes 5, 6 and 7 come only from `render` (unit P2).
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Param } from '@/core/effects';
import { FAMILIES, LOOKS } from '@/effects/meta';
import { CATALOGUE as REAL_CATALOGUE } from '@/models/catalogue';
import { EXIT, run } from '../src/main';
import {
  BODY_A,
  CATALOGUE,
  CATALOGUE_URLS,
  captureIo,
  fakeDist,
  request,
  stubHuggingFace,
  tempDir,
} from './helpers';

let hf: Awaited<ReturnType<typeof stubHuggingFace>>;
let tmp: Awaited<ReturnType<typeof tempDir>>;
let env: Record<string, string>;

beforeEach(async () => {
  hf = await stubHuggingFace();
  tmp = await tempDir();
  env = { DEPTH_ATLAS_HOME: join(tmp.dir, 'home') };
});
afterEach(async () => {
  await hf.close();
  await tmp.cleanup();
});

/** Runs the CLI against the small catalogue and the stub Hugging Face. */
async function cli(...argv: string[]) {
  const { io, out } = captureIo(env, { fetch: hf.fetch, catalogue: CATALOGUE });
  const code = await run(argv, io);
  return { code, ...out };
}

/** stdout must be exactly one JSON document. */
const doc = (stdout: string) => JSON.parse(stdout) as Record<string, unknown> & { schemaVersion: number };

/** What the help must say about a param: everything an agent needs to pass a valid value. */
function facts(p: Param): string[] {
  switch (p.kind) {
    case 'number':
      return [
        `${p.min}..${p.max}`,
        `step ${p.step}`,
        `default ${p.default}`,
        ...(p.unit ? [p.unit.long.trim()] : []),
      ];
    case 'select':
      return [p.options.map((o) => o.value).join(', '), `default ${p.default}`];
    default:
      return [`default ${p.default}`];
  }
}

describe('help', () => {
  it.each([
    [],
    ['--help'],
    ['looks', '--help'],
    ['models', '--help'],
    ['models', 'list', '--help'],
    ['models', 'pull', '--help'],
    ['models', 'rm', '--help'],
    ['serve', '--help'],
  ])(
    '%j lists every look, param (range, step, unit, options, default) and preset from LOOKS',
    async (...argv) => {
      const r = await cli(...argv);
      expect(r.code).toBe(EXIT.ok);
      for (const look of LOOKS) {
        const lines = r.stdout.split('\n');
        const start = lines.indexOf(
          `  ${look.id}: ${look.label} (${FAMILIES.find((f) => f.id === look.family)?.label})`,
        );
        expect(start, look.id).toBeGreaterThan(0);
        const block = lines.slice(start, lines.indexOf('', start));
        for (const p of look.params) {
          const line = block.find((l) => l.trimStart().startsWith(`${p.id} `) && l.includes(p.label));
          expect(line, `${look.id}.${p.id}`).toBeDefined();
          for (const f of facts(p)) expect(line).toContain(f);
        }
        expect(block).toContain(`    presets: ${look.presets.map((p) => p.id).join(', ')}`);
      }
      expect(r.stdout).toContain('Exit codes:');
    },
  );

  it('--help with --json is one document too', async () => {
    const r = await cli('looks', '--help', '--json');
    expect(r.code).toBe(EXIT.ok);
    expect(doc(r.stdout)).toEqual({ schemaVersion: 1, help: expect.stringContaining('Exit codes:') });
  });
});

describe('looks', () => {
  it('--json prints one document with every look, family, param and preset, as in LOOKS', async () => {
    const r = await cli('looks', '--json');
    expect(r.code).toBe(EXIT.ok);
    expect(doc(r.stdout)).toEqual({
      schemaVersion: 1,
      families: JSON.parse(JSON.stringify(FAMILIES)),
      looks: JSON.parse(JSON.stringify(LOOKS)),
    });
    expect(r.stderr).toBe('');
  });

  it('without --json prints one line per look', async () => {
    const r = await cli('looks');
    expect(r.stdout.trim().split('\n')).toHaveLength(LOOKS.length);
  });
});

describe('models', () => {
  it('list --json: size, licence, tier and state of every catalogue model', async () => {
    const { io, out } = captureIo(env);
    expect(await run(['models', 'list', '--json'], io)).toBe(EXIT.ok);
    const d = doc(out.stdout) as unknown as {
      dir: string;
      models: { id: string; bytes: number; tier: string; licence: { spdx: string }; state: string }[];
    };
    expect(d.dir).toBe(join(tmp.dir, 'home', 'models'));
    expect(d.models.map((m) => m.id)).toEqual(REAL_CATALOGUE.map((m) => m.id));
    for (const [i, m] of d.models.entries()) {
      const entry = REAL_CATALOGUE[i];
      expect(m).toMatchObject({ tier: entry.tier, licence: entry.licence, state: 'absent' });
      const distinct = new Map(entry.variants.map((v) => [v.file.revision + v.file.path, v.file.bytes]));
      expect(m.bytes).toBe([...distinct.values()].reduce((a, b) => a + b));
    }
  });

  it('pull writes under DEPTH_ATLAS_HOME, logs progress as JSON lines on stderr, and exits 0', async () => {
    const r = await cli('models', 'pull', 'alpha', '--json');
    expect(r.code).toBe(EXIT.ok);
    const d = doc(r.stdout) as unknown as { files: { path: string; bytes: number }[] };
    expect(d.files.map((f) => f.path)).toEqual([
      join(tmp.dir, 'home', 'models', 'alpha', 'r1', 'onnx', 'a.onnx'),
      join(tmp.dir, 'home', 'models', 'alpha', 'r1', 'b.onnx'),
    ]);
    expect(await readFile(d.files[0].path)).toEqual(Buffer.from(BODY_A));
    const lines = r.stderr
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { event: string });
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.every((l) => l.event === 'progress')).toBe(true);
    expect(hf.fetched.every((u) => CATALOGUE_URLS.has(u))).toBe(true);

    const list = doc((await cli('models', 'list', '--json')).stdout) as unknown as {
      models: { state: string }[];
    };
    expect(list.models.map((m) => m.state)).toEqual(['ready', 'absent']);
  });

  it('pull resumes after a dropped connection: exit 4, then exit 0 with a range request', async () => {
    hf.dropAfter(50_000);
    const failed = await cli('models', 'pull', 'alpha', '--json');
    expect(failed.code).toBe(EXIT.download);
    expect(doc(failed.stdout)).toMatchObject({ schemaVersion: 1, error: { code: 4 } });
    const ok = await cli('models', 'pull', 'alpha');
    expect(ok.code).toBe(EXIT.ok);
    expect(ok.stdout).toMatch(/^alpha: ready/);
    expect(hf.requests.filter((q) => q.range)).toEqual([expect.objectContaining({ range: 'bytes=50000-' })]);
  });

  it('pull exits 4 when the download fails its sha256 check', async () => {
    hf.corrupt(true);
    const r = await cli('models', 'pull', 'beta');
    expect(r.code).toBe(EXIT.download);
    expect(r.stderr).toMatch(/download failed \(integrity\)/);
  });

  it('rm deletes the folder (exit 0), then exits 3: not installed', async () => {
    expect((await cli('models', 'pull', 'beta')).code).toBe(EXIT.ok);
    const r = await cli('models', 'rm', 'beta', '--json');
    expect(r.code).toBe(EXIT.ok);
    expect(doc(r.stdout)).toEqual({
      schemaVersion: 1,
      model: 'beta',
      removed: join(tmp.dir, 'home', 'models', 'beta'),
    });
    const again = await cli('models', 'rm', 'beta', '--json');
    expect(again.code).toBe(EXIT.notInstalled);
    expect(doc(again.stdout)).toEqual({
      schemaVersion: 1,
      error: { code: 3, message: 'beta is not installed' },
    });
  });
});

describe('exit 2: bad arguments', () => {
  it.each([
    [['bogus']],
    [['models']],
    [['models', 'pull']],
    [['models', 'pull', 'gamma']],
    [['models', 'pull', '../../etc/passwd']],
    [['models', 'pull', 'https://evil.example/x.onnx']],
    [['models', 'rm', 'alpha', 'beta']],
    [['looks', '--port', '1']],
    [['looks', '--nope']],
    [['serve', '--port', 'x']],
    [['serve', '--port', '70000']],
  ])('%j', async (argv) => {
    const r = await cli(...argv, '--json');
    expect(r.code).toBe(EXIT.args);
    expect(doc(r.stdout)).toMatchObject({ schemaVersion: 1, error: { code: 2 } });
    expect(hf.fetched).toEqual([]);
  });

  it('without --json the message goes to stderr and stdout stays empty', async () => {
    const r = await cli('models', 'pull', 'gamma');
    expect(r.code).toBe(EXIT.args);
    expect(r.stdout).toBe('');
    expect(r.stderr).toMatch(/unknown model gamma; one of: alpha, beta/);
  });
});

describe('serve', () => {
  it('prints its URL as one document, serves the app, and exits 0 when stopped', async () => {
    const dist = await fakeDist(tmp.dir);
    const { io, out } = captureIo(env, {
      dist,
      catalogue: CATALOGUE,
      onServe: (s) => {
        void request(s.port, '/').then((r) => {
          expect(r.status).toBe(200);
          void s.close();
        });
      },
    });
    expect(await run(['serve', '--port', '0', '--json'], io)).toBe(EXIT.ok);
    expect(doc(out.stdout)).toEqual({
      schemaVersion: 1,
      url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/$/),
    });
  });

  it('exits 1 when the port is taken', async () => {
    const busy = createServer();
    await new Promise<void>((resolve) => busy.listen(0, '127.0.0.1', resolve));
    const port = (busy.address() as AddressInfo).port;
    const { io, out } = captureIo(env, { dist: await fakeDist(tmp.dir) });
    expect(await run(['serve', '--port', String(port), '--json'], io)).toBe(EXIT.other);
    expect(doc(out.stdout)).toMatchObject({ error: { code: 1, message: expect.stringMatching(/in use/) } });
    busy.close();
  });

  it('exits 1 without the app build', async () => {
    const { io, out } = captureIo(env);
    expect(await run(['serve', '--port', '0'], io)).toBe(EXIT.other);
    expect(out.stderr).toMatch(/no app build/);
  });
});
