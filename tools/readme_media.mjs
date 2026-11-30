// README media from the real app: the hero GIF (docs/img/demo.gif) and the grid of all 16 looks
// (docs/img/looks.webp), both on fixture b (outdoor-fishmonger, CC0), so no model is downloaded.
//
// Usage (from the repo root; needs ffmpeg on PATH or in FFMPEG, and Google Chrome installed):
//   cd app && npm ci && npx vite --mode test --port 5390 --strictPort    # in one terminal
//   node tools/readme_media.mjs                                          # in another
// Options (env): BASE_URL (default http://localhost:5390), OUT (default docs/img), WIDTH (GIF width, default 640).
//
// Only fixture b may be used for README images (tools/portraits/SOURCES.md: the NASA portraits are test
// fixtures only). @playwright/test is resolved from app/node_modules; this script adds no dependency.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(ROOT, 'app', 'package.json'));
const { chromium } = require('@playwright/test');

const BASE = process.env.BASE_URL ?? 'http://localhost:5390';
const OUT = resolve(ROOT, process.env.OUT ?? 'docs/img');
const WIDTH = Number(process.env.WIDTH ?? 640);
const FFMPEG = process.env.FFMPEG ?? 'ffmpeg';
const FIXTURE = 'b';

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });

try {
  await demoGif();
  await looksGrid();
} finally {
  await browser.close();
}

/** The editor on fixture b: a slider drag (the avatar rail follows), then a tour of the four effects. */
async function demoGif() {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1500 }, deviceScaleFactor: 1 });
  await page.goto(`${BASE}/?fixture=${FIXTURE}`);
  const preview = page.getByTestId('preview');
  await preview.waitFor({ timeout: 30_000 });
  await page.waitForSelector('[data-testid="preview"][data-rendered="true"]', { timeout: 30_000 });

  // Clip: preview + controls + the dark avatar panel (the header and the light panel are left out).
  const p = await preview.boundingBox();
  const rail = await page.getByTestId('rail-dark').boundingBox();
  const exp = await page.getByRole('button', { name: 'Export', exact: true }).boundingBox();
  const pad = 16;
  const clip = {
    x: Math.round(p.x - pad),
    y: Math.round(p.y - pad),
    width: Math.round(exp.x + exp.width + pad - (p.x - pad)),
    height: Math.round(rail.y + rail.height + pad - (p.y - pad)),
  };

  const dir = mkdtempSync(join(tmpdir(), 'portrait-lab-gif-'));
  const frames = []; // [file, seconds]
  const settle = () => page.waitForTimeout(450); // render + the rail's 200 ms throttle
  const shot = async (seconds) => {
    await settle();
    const file = join(dir, `f${String(frames.length).padStart(3, '0')}.png`);
    await page.screenshot({ path: file, clip });
    frames.push([file, seconds]);
  };
  const tab = (name) => page.getByRole('tablist', { name: 'Effect' }).getByRole('tab', { name, exact: true }).click();
  const preset = (effect, name) =>
    page.getByRole('group', { name: `${effect} presets` }).getByRole('button', { name, exact: true }).click();

  try {
    await shot(1.4); // moiré sunset, the default look

    // Drag the wavelength slider right, then back: the preview and the rail follow.
    const thumb = page.getByRole('slider', { name: 'Wavelength' });
    const box = await thumb.boundingBox();
    const x0 = box.x + box.width / 2;
    const y0 = box.y + box.height / 2;
    await page.mouse.move(x0, y0);
    await page.mouse.down();
    for (const dx of [20, 45, 70, 95, 120, 95, 60, 25, 0, -25, -45, -25, 0]) {
      await page.mouse.move(x0 + dx, y0, { steps: 3 });
      await shot(0.22);
    }
    await page.mouse.up();
    await page.getByRole('button', { name: 'Reset' }).click();

    for (const [effect, name, secs] of [
      ['Moiré', 'Accent', 1.1],
      ['Moiré', 'Radial', 1.1],
      ['Moiré', 'Woven', 1.1],
    ]) {
      await preset(effect, name);
      await shot(secs);
    }
    for (const [effect, names] of [
      ['Bands', ['Muted', 'Sunset cycle']],
      ['Topo', ['Mono', 'Accent']],
      ['Depth', ['Sunset']],
    ]) {
      await tab(effect);
      for (const name of names) {
        await preset(effect, name);
        await shot(1.2);
      }
    }
    await tab('Moiré');
    await preset('Moiré', 'Sunset');
    await shot(0.6);

    // ffmpeg concat list with per-frame durations (the last frame is listed twice, as concat requires).
    const list = join(dir, 'list.txt');
    const lines = frames.flatMap(([f, s]) => [`file '${f}'`, `duration ${s}`]);
    lines.push(`file '${frames[frames.length - 1][0]}'`);
    writeFileSync(list, lines.join('\n') + '\n');
    const scale = `scale=${WIDTH}:-1:flags=lanczos`;
    const palette = join(dir, 'palette.png');
    const ff = (args) => execFileSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
    ff(['-f', 'concat', '-safe', '0', '-i', list, '-vf', `${scale},palettegen=max_colors=128:stats_mode=full`, palette]);
    ff([
      '-f', 'concat', '-safe', '0', '-i', list, '-i', palette,
      '-lavfi', `${scale}[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle`,
      '-loop', '0', join(OUT, 'demo.gif'),
    ]);
    console.log(`wrote ${join(OUT, 'demo.gif')} (${frames.length} frames, clip ${clip.width}x${clip.height})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  await page.close();
}

/** All 16 presets rendered by the app's renderer (the ?parity=1 page), 4 x 4, labelled, as WebP. */
async function looksGrid() {
  const page = await browser.newPage({ viewport: { width: 800, height: 800 } });
  await page.goto(`${BASE}/?parity=1`);
  await page.waitForFunction(() => !!window.__parity);
  const looks = [
    ['moire', 'sunset', 'Moiré sunset (default)'],
    ['moire', 'mono', 'Moiré mono'],
    ['moire', 'accent', 'Moiré accent'],
    ['moire', 'radial', 'Moiré radial'],
    ['moire', 'rgb', 'Moiré RGB'],
    ['moire', 'dots', 'Moiré dots'],
    ['moire', 'woven', 'Moiré woven'],
    ['bands', 'muted', 'Bands muted'],
    ['bands', 'butter_brick', 'Bands butter brick'],
    ['bands', 'sunset_cycle', 'Bands sunset cycle'],
    ['bands', 'coral', 'Bands coral'],
    ['topo', 'mono', 'Topo mono'],
    ['topo', 'accent', 'Topo accent'],
    ['depth', 'sunset', 'Depth sunset'],
    ['depth', 'subject', 'Depth subject'],
    ['depth', 'raw', 'Depth raw'],
  ];
  const pngs = [];
  for (const [effect, preset] of looks) {
    pngs.push(await page.evaluate(([e, p, f]) => window.__parity.render(f, e, p), [effect, preset, FIXTURE]));
  }
  const webp = await page.evaluate(
    async ({ pngs, labels }) => {
      const T = 300; // tile
      const G = 12; // gap
      const L = 30; // label height
      const C = 4;
      const R = Math.ceil(pngs.length / C);
      const cv = document.createElement('canvas');
      cv.width = C * T + (C + 1) * G;
      cv.height = R * (T + L) + (R + 1) * G;
      const g = cv.getContext('2d');
      g.fillStyle = '#0d1117';
      g.fillRect(0, 0, cv.width, cv.height);
      g.font = '15px system-ui, -apple-system, sans-serif';
      g.fillStyle = '#7d8590';
      g.textBaseline = 'middle';
      for (let i = 0; i < pngs.length; i++) {
        const blob = await (await fetch(`data:image/png;base64,${pngs[i]}`)).blob();
        // the same high-quality downscale the app uses for exports below 1024
        const bmp = await createImageBitmap(blob, { resizeWidth: T, resizeHeight: T, resizeQuality: 'high' });
        const x = G + (i % C) * (T + G);
        const y = G + Math.floor(i / C) * (T + L + G);
        g.drawImage(bmp, x, y);
        g.fillText(labels[i], x + 2, y + T + L / 2);
      }
      return cv.toDataURL('image/webp', 0.9).split(',')[1];
    },
    { pngs, labels: looks.map((l) => l[2]) },
  );
  writeFileSync(join(OUT, 'looks.webp'), Buffer.from(webp, 'base64'));
  console.log(`wrote ${join(OUT, 'looks.webp')}`);
  await page.close();
}
