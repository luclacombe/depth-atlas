// The built CLI (dist/cli.js, `npm run build`) runs under plain Node: esbuild resolved the app's '@/' imports.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';
import { LOOKS } from '@/effects/meta';
import { tempDir } from './helpers';

const CLI = new URL('../dist/cli.js', import.meta.url).pathname;
const exec = promisify(execFile);

describe('dist/cli.js', () => {
  beforeAll(() => {
    if (!existsSync(CLI)) throw new Error('dist/cli.js is missing: run npm run build first');
  });

  it('prints help and the looks', async () => {
    const help = await exec(process.execPath, [CLI, '--help']);
    for (const look of LOOKS) expect(help.stdout).toContain(`  ${look.id}: `);
    const looks = await exec(process.execPath, [CLI, 'looks', '--json']);
    expect(JSON.parse(looks.stdout).looks).toHaveLength(LOOKS.length);
  });

  it('lists models from DEPTH_ATLAS_HOME and exits 2 on a bad argument', async () => {
    const tmp = await tempDir();
    try {
      const env = { ...process.env, DEPTH_ATLAS_HOME: tmp.dir };
      const list = await exec(process.execPath, [CLI, 'models', 'list', '--json'], { env });
      expect(JSON.parse(list.stdout).dir).toBe(`${tmp.dir}/models`);
      await expect(exec(process.execPath, [CLI, 'models', 'pull', 'nope'], { env })).rejects.toMatchObject({
        code: 2,
      });
    } finally {
      await tmp.cleanup();
    }
  });
});
