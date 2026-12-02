// Every preset compiles and renders a real picture (effects.md §6: v0's 16 presets, plus topo sunset from L2 and moiré fringes and fringes-accent from L5). The parity goldens cover one
// preset per shader path; this covers the rest (colour presets on the same paths) on fixture b.
// CONTACT_DIR=<dir> also writes each render as <dir>/<effect>-<preset>.png (for a contact sheet).
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { decodePng } from '../lib/png';
import { ALL_PRESETS, invoke, openParity } from './page';

test('all 19 v0-look presets render on fixture b', async ({ page }) => {
  test.setTimeout(180_000);
  expect(ALL_PRESETS).toHaveLength(19);
  await openParity(page);
  const dir = process.env.CONTACT_DIR;
  if (dir) mkdirSync(dir, { recursive: true });
  for (const { effect, preset } of ALL_PRESETS) {
    const b64 = await invoke(page, 'render', 'b', effect, preset);
    const png = decodePng(Buffer.from(b64, 'base64'));
    expect([png.width, png.height]).toEqual([1024, 1024]);
    // a real picture: many distinct colours, not a flat fill
    const colours = new Set<number>();
    for (let i = 0; i < png.data.length; i += 4 * 97)
      colours.add((png.data[i] << 16) | (png.data[i + 1] << 8) | png.data[i + 2]);
    expect(colours.size, `${effect}/${preset}`).toBeGreaterThan(50);
    if (dir) writeFileSync(join(dir, `${effect}-${preset}.png`), Buffer.from(b64, 'base64'));
  }
});
