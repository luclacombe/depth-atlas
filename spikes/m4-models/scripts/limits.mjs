// Print the WebGPU adapter limits Chrome exposes on this machine (headless, Metal).
import { chromium } from 'playwright';
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu'] });
const p = await b.newPage();
await p.goto(process.argv[2] ?? 'http://localhost:5281/');
console.log(await p.evaluate(async () => {
  const a = await navigator.gpu.requestAdapter();
  const o = {};
  for (const k in a.limits) o[k] = a.limits[k];
  return JSON.stringify(o);
}));
await b.close();
