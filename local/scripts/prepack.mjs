// Runs before `npm pack` and `npm publish` (after `build:app`): puts the project's README and LICENSE next to
// package.json, where npm looks for them (they live at the repository root; the copies are not committed), and
// stops if the package would not hold the CLI and the app build.
import { copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const here = import.meta.dirname;
const root = resolve(here, '../..');
const pkg = resolve(here, '..');

for (const must of ['dist/cli.js', 'dist/app/index.html', 'dist/app/licences.txt'])
  if (!existsSync(resolve(pkg, must))) throw new Error(`${must} is missing: the package would be empty`);

for (const file of ['README.md', 'LICENSE']) await copyFile(resolve(root, file), resolve(pkg, file));
