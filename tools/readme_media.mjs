// README stills from the real app, all on fixture b (outdoor-fishmonger, CC0), so no model is downloaded:
//   docs/img/looks.webp    every look on the portrait, as the home page lists them (its static thumbnails)
//   docs/img/editor.webp   the editor on Moiré, Sunset
//   docs/img/compose.webp  Moiré + Features in chroma mode
// (docs/img/depth-precision.webp comes from the Python reference, not from this script.)
//
// Usage (from the repo root; needs Google Chrome installed):
//   cd app && npm ci && npx vite --mode test --port 5390 --strictPort    # in one terminal
//   node tools/readme_media.mjs                                          # in another
// Options (env): BASE_URL (default http://localhost:5390), OUT (default docs/img).
//
// Only fixture b may be used for README images (tools/portraits/SOURCES.md: the NASA portraits are test
// fixtures only). @playwright/test is resolved from app/node_modules; this script adds no dependency.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'app', 'package.json'));
const { chromium } = require('@playwright/test');

const BASE = process.env.BASE_URL ?? 'http://localhost:5390';
const OUT = resolve(ROOT, process.env.OUT ?? 'docs/img');
const FIXTURE = 'b';

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });

try {
  await looksSheet();
  await editorStills();
} finally {
  await browser.close();
}

function write(name, base64) {
  const bytes = Buffer.from(base64, 'base64');
  writeFileSync(join(OUT, name), bytes);
  console.log(`wrote docs/img/${name} (${bytes.length.toLocaleString()} B)`);
}

/** A PNG screenshot as WebP: the browser's own encoder, so the script needs no image library. */
async function toWebp(png, quality) {
  const page = await browser.newPage();
  const webp = await page.evaluate(
    async ({ png, quality }) => {
      const bmp = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob());
      const cv = document.createElement('canvas');
      cv.width = bmp.width;
      cv.height = bmp.height;
      cv.getContext('2d').drawImage(bmp, 0, 0);
      return cv.toDataURL('image/webp', quality).split(',')[1];
    },
    { png, quality },
  );
  await page.close();
  return webp;
}

/** The looks as the home page lists them, in its order and with its labels, each as its 256 px thumbnail. */
async function looksSheet() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.goto(`${BASE}/`);
  const looks = await page.$$eval('button[data-look]', (els) =>
    els.map((e) => ({ id: e.dataset.look, label: e.textContent.trim() })),
  );
  const webp = await page.evaluate(async (looks) => {
    const T = 200; // tile
    const G = 8; // gap
    const L = 22; // label height
    const C = 6;
    const R = Math.ceil(looks.length / C);
    const cv = document.createElement('canvas');
    cv.width = C * T + (C + 1) * G;
    cv.height = R * (T + L) + (R + 1) * G;
    const g = cv.getContext('2d');
    g.fillStyle = '#0f1012';
    g.fillRect(0, 0, cv.width, cv.height);
    g.font = '13px system-ui, -apple-system, sans-serif';
    g.fillStyle = '#b8bdc4';
    g.textBaseline = 'middle';
    for (const [i, { id, label }] of looks.entries()) {
      const img = new Image();
      img.src = `/looks/${id}.webp`;
      await img.decode();
      const x = G + (i % C) * (T + G);
      const y = G + Math.floor(i / C) * (T + L + G);
      g.drawImage(img, x, y, T, T);
      g.fillText(label, x, y + T + L / 2);
    }
    return cv.toDataURL('image/webp', 0.82).split(',')[1];
  }, looks);
  write('looks.webp', webp);
  await page.close();
}

/** The editor on the default look, then compose with B set to Features. */
async function editorStills() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 });
  await page.goto(`${BASE}/?fixture=${FIXTURE}`);
  await page.getByRole('button', { name: 'Try it with your photo' }).first().click();
  const drawn = () =>
    page.waitForSelector('[data-testid="preview"][data-rendered="true"]', { timeout: 60_000 });
  const shot = async (name) => {
    await page.mouse.move(0, 0); // no hover state in the picture
    await page.waitForTimeout(500); // the tiles and the field tabs settle after the preview
    write(name, await toWebp((await page.screenshot()).toString('base64'), 0.85));
  };

  await drawn();
  await shot('editor.webp');

  await page.getByRole('button', { name: '+ Compose' }).click();
  await page.getByLabel('Look B').selectOption('dino');
  await drawn();
  await shot('compose.webp');
  await page.close();
}
