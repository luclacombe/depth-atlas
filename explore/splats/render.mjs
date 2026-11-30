// Serve viewer/ locally, drive it with headless Chrome (SwiftShader/ANGLE WebGL), screenshot PNGs.
//
// A) portrait-lab signal clouds (made by make_ply.py):
//    node render.mjs lab1 lab2                      all default shots -> ../out/splats/<stem>/<effect>_<yaw>.png
//    node render.mjs lab1 --effects voxel --yaws 0,20   cross-product subset
//    node render.mjs lab1 --only none_0,strokes_20      explicit effect_yaw list
// B) any external 3DGS .ply (fal / SHARP / TripoSplat / ...):
//    node render.mjs --ply /abs/or/rel/model.ply --out ../out/fal/lab1/idol_splats \
//         [--effects none,dissolve,voxel,strokes] [--yaws 0,20,35] [--pitch 0] [--flip] [--dist 1] [--zoom 1]
//    --flip  = file is y-down (COLMAP convention); --dist<1 moves the camera closer.
// Common: --size 1024   --serve (just serve viewer/ on :8765)
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "viewer");
const outRoot = path.join(here, "..", "out", "splats");
const CHROME = process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const args = process.argv.slice(2);
const VALUE_FLAGS = ["--only", "--size", "--ply", "--out", "--effects", "--yaws", "--pitch", "--dist", "--zoom"];
const flag = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const stems = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && VALUE_FLAGS.includes(args[i - 1])));
const size = parseInt(flag("--size", "1024"));
const extPly = flag("--ply", null) ? path.resolve(flag("--ply")) : null;
const pitch = parseFloat(flag("--pitch", "0"));
const extra = `&flip=${args.includes("--flip") ? 1 : 0}&dist=${flag("--dist", "1")}&zoom=${flag("--zoom", "1")}`;

// effect, yaw, pitch
const ALL = [
  ["none", 0], ["none", 20], ["none", 35],
  ["dissolve", 0], ["dissolve", 20],
  ["voxel", 0], ["voxel", 20],
  ["strokes", 0], ["strokes", 20],
];
let shots = ALL;
if (flag("--only", null)) { const s = new Set(flag("--only").split(",")); shots = ALL.filter(([e, y]) => s.has(`${e}_${y}`)); }
if (flag("--effects", null) || flag("--yaws", null) || extPly) {
  const effs = (flag("--effects", null) || "none,dissolve,voxel,strokes").split(",");
  const yaws = (flag("--yaws", null) || (extPly ? "0,20,35" : "0,20,35")).split(",").map(Number);
  shots = effs.flatMap((e) => yaws.map((y) => [e, y]));
}
if (!extPly && !stems.length && !args.includes("--serve")) { console.error("give stems or --ply"); process.exit(1); }

const MIME = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".ply": "application/octet-stream", ".png": "image/png" };
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (extPly && u === "/__ext/model.ply") {
    res.writeHead(200, { "content-type": "application/octet-stream", "cache-control": "no-store" });
    return fs.createReadStream(extPly).pipe(res);
  }
  const f = path.join(root, u === "/" ? "index.html" : u);
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end("nf"); }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(args.includes("--serve") ? 8765 : 0, "127.0.0.1", r));
const port = server.address().port;
console.log("serving", root, "on", port);
if (args.includes("--serve")) { await new Promise(() => {}); }

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"],
});
const ctx = await browser.newContext({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });

const jobs = extPly ? [{ name: path.basename(extPly), ply: "__ext/model.ply", dir: path.resolve(flag("--out", path.join(outRoot, path.basename(extPly, ".ply")))) }]
  : stems.map((st) => ({ name: st, ply: `ply/${st}.ply`, dir: path.join(outRoot, st) }));
for (const job of jobs) {
  fs.mkdirSync(job.dir, { recursive: true });
  for (const [effect, yaw] of shots) {
    const t0 = Date.now();
    const page = await ctx.newPage();
    page.on("console", (m) => { if (["error", "warning"].includes(m.type()) && !/GL Driver|404/.test(m.text())) console.log("  [page]", m.text().slice(0, 200)); });
    page.on("pageerror", (e) => { console.log("  [pageerror]", String(e).slice(0, 300)); page.evaluate((m) => { window.__error = m; }, String(e)).catch(() => {}); });
    const url = `http://127.0.0.1:${port}/index.html?ply=${job.ply}&effect=${effect}&yaw=${yaw}&pitch=${pitch}&size=${size}&shot=1${extra}`;
    await page.goto(url, { waitUntil: "commit", timeout: 120000 });
    await page.waitForFunction(() => window.__ready || window.__error, null, { timeout: 600000, polling: 500 });
    const err = await page.evaluate(() => window.__error);
    if (err) { console.log("  ERROR", err); await page.close(); continue; }
    // wait until two consecutive screenshots agree (Spark sorts/updates asynchronously)
    let prev = null, buf;
    for (let k = 0; k < 14; k++) {
      await page.waitForTimeout(500);
      buf = await page.screenshot({ type: "png", timeout: 180000 });
      if (prev && Buffer.compare(prev, buf) === 0) break;
      prev = buf;
    }
    const file = path.join(job.dir, `${effect}_${yaw}.png`);
    fs.writeFileSync(file, buf);
    console.log(`  ${job.name} ${effect} yaw=${yaw}  ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${file}`);
    await page.close();
  }
}
await browser.close();
server.close();
