// node debug/run_debug.mjs <ep> [sessionOptionsJson]  -> results/modnet_debug_<ep>.json
import { chromium } from 'playwright';
import { writeFileSync } from 'node:fs';
const [ep = 'webgpu', opts = '{}', tag = ep] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-unsafe-webgpu'] });
const p = await b.newPage();
p.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text().slice(0, 300)); });
await p.goto('http://localhost:5199/debug.html');
await p.waitForFunction(() => window.debug);
const r = await p.evaluate(([e, o]) => window.debug.run(e, JSON.parse(o)), [ep, opts]);
writeFileSync(`results/modnet_debug_${tag}.json`, JSON.stringify(r));
console.log(tag, r.length, 'outputs');
await b.close();
