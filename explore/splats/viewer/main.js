// Splat viewer: three.js + Spark. Query params:
//   ply=ply/lab1.ply   splat file (relative to this page). For effect=strokes the
//                          "<name>_strokes.ply" sibling is loaded automatically.
//   yaw=20 pitch=0         camera orbit about the face centre, degrees. +yaw = camera moves to
//                          the viewer's right (we see more of the subject's left cheek).
//   effect=none|dissolve|voxel|strokes
//   zoom=1.0 size=1024 seed=1 shot=1 (hide the HUD)
// External (non-portrait-lab) 3DGS .ply, i.e. no <name>.json next to it, switches to "fit" mode:
//   the camera orbits the robust bounding-sphere centre of the splats, looking from +z.
//   flip=1   file is y-down/z-forward (COLMAP style); rotate 180 deg about x
//   dist=1.0 camera distance multiplier (smaller = closer)
//   Effect sizes scale with the cloud's radius, so they adapt to any model scale.
import * as THREE from "three";
import { SparkRenderer, SplatMesh } from "@sparkjsdev/spark";

const q = new URLSearchParams(location.search);
const num = (k, d) => (q.has(k) ? parseFloat(q.get(k)) : d);
const plyParam = q.get("ply") || "ply/lab1.ply";
const effect = q.get("effect") || "none";
const yaw = num("yaw", 0), pitch = num("pitch", 0), zoom = num("zoom", 1);
const size = num("size", Math.min(innerWidth, innerHeight)) | 0;
const seed = num("seed", 1);
const flip = num("flip", 0) > 0, distMul = num("dist", 1);
if (q.get("shot")) document.body.classList.add("shot");
const msg = document.getElementById("msg");
const say = (t) => { msg.textContent = t; };

const SH0 = 0.28209479177387814;
const deg = Math.PI / 180;

// ------------------------------------------------------------------ scene
const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);
renderer.setSize(size, size);
renderer.setClearColor(0x0d1117, 1);
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d1117);
const camera = new THREE.PerspectiveCamera(50, 1, 0.02, 50);
const spark = new SparkRenderer({ renderer, falloff: effect === "voxel" ? 0.0 : 1.0 });
scene.add(spark);

// ------------------------------------------------------------------ PLY (our own writer's layout, all float32)
const TYPES = { float: [4, "getFloat32"], double: [8, "getFloat64"], uchar: [1, "getUint8"], char: [1, "getInt8"], ushort: [2, "getUint16"], short: [2, "getInt16"], uint: [4, "getUint32"], int: [4, "getInt32"] };
async function loadPly(url, flipYZ = false) {
  const buf = await (await fetch(url)).arrayBuffer();
  const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(8192, buf.byteLength)));
  const hEnd = head.indexOf("end_header\n") + "end_header\n".length;
  if (!/format binary_little_endian/.test(head)) throw new Error("only binary_little_endian PLY supported");
  const n = parseInt(/element vertex (\d+)/.exec(head)[1]);
  let off = 0; const P = {};
  for (const m of head.slice(0, hEnd).matchAll(/property (\w+) (\w+)/g)) { const [sz, fn] = TYPES[m[1]]; P[m[2]] = { off, fn }; off += sz; }
  const stride = off, dv = new DataView(buf, hEnd);
  const rd = (i, k) => dv[P[k].fn](i * stride + P[k].off, true);
  const S = {
    n, pos: new Float32Array(n * 3), sc: new Float32Array(n * 3), rot: new Float32Array(n * 4),
    col: new Float32Array(n * 3), op: new Float32Array(n), subj: new Float32Array(n), hasSubject: "subject" in P,
  };
  for (let i = 0; i < n; i++) {
    let x = rd(i, "x"), y = rd(i, "y"), z = rd(i, "z");
    let w = rd(i, "rot_0"), qx = rd(i, "rot_1"), qy = rd(i, "rot_2"), qz = rd(i, "rot_3");
    if (flipYZ) { y = -y; z = -z; [w, qx, qy, qz] = [-qx, w, -qz, qy]; } // 180 deg about x
    S.pos[i * 3] = x; S.pos[i * 3 + 1] = y; S.pos[i * 3 + 2] = z;
    S.sc[i * 3] = Math.exp(rd(i, "scale_0")); S.sc[i * 3 + 1] = Math.exp(rd(i, "scale_1")); S.sc[i * 3 + 2] = Math.exp(rd(i, "scale_2"));
    S.rot.set([w, qx, qy, qz], i * 4); // w,x,y,z
    S.col[i * 3] = rd(i, "f_dc_0") * SH0 + 0.5; S.col[i * 3 + 1] = rd(i, "f_dc_1") * SH0 + 0.5; S.col[i * 3 + 2] = rd(i, "f_dc_2") * SH0 + 0.5;
    S.op[i] = 1 / (1 + Math.exp(-rd(i, "opacity")));
    S.subj[i] = P.subject ? rd(i, "subject") : 1;
  }
  return S;
}

// robust centre/radius of a cloud (percentiles on a subsample, ignores floaters)
function fitCloud(S) {
  const step = Math.max(1, Math.floor(S.n / 50000)), xs = [], ys = [], zs = [];
  for (let i = 0; i < S.n; i += step) if (S.op[i] > 0.3) { xs.push(S.pos[i * 3]); ys.push(S.pos[i * 3 + 1]); zs.push(S.pos[i * 3 + 2]); }
  const med = (a) => { a.sort((p, q) => p - q); return a[a.length >> 1]; };
  const c = [med(xs), med(ys), med(zs)];
  const d = xs.map((x, k) => Math.hypot(x - c[0], ys[k] - c[1], zs[k] - c[2])).sort((p, q) => p - q);
  return { centre: c, radius: d[Math.floor(d.length * 0.95)] };
}

// ------------------------------------------------------------------ noise
function hash(x, y, z, s = 0) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x9e3779b1) ^ Math.imul((s + seed * 101) | 0, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
const sm = (t) => t * t * (3 - 2 * t);
function vnoise(x, y, z, s = 0) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = sm(x - ix), fy = sm(y - iy), fz = sm(z - iz);
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(hash(ix, iy, iz, s), hash(ix + 1, iy, iz, s), fx), l(hash(ix, iy + 1, iz, s), hash(ix + 1, iy + 1, iz, s), fx), fy),
    l(l(hash(ix, iy, iz + 1, s), hash(ix + 1, iy, iz + 1, s), fx), l(hash(ix, iy + 1, iz + 1, s), hash(ix + 1, iy + 1, iz + 1, s), fx), fy), fz);
}
const fbm = (x, y, z, s = 0) => 0.55 * vnoise(x, y, z, s) + 0.3 * vnoise(x * 2.1, y * 2.1, z * 2.1, s + 1) + 0.15 * vnoise(x * 4.3, y * 4.3, z * 4.3, s + 2);
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

let U = 1; // length unit: 1 for the portrait clouds, radius/0.3 for external models
// ------------------------------------------------------------------ effects: S -> list of splats
// Output arrays are plain growing lists written straight into the SplatMesh.
function makeOut(cap) {
  return { n: 0, pos: new Float32Array(cap * 3), sc: new Float32Array(cap * 3), rot: new Float32Array(cap * 4), col: new Float32Array(cap * 3), op: new Float32Array(cap) };
}
function push(O, p, s, r, c, o) {
  const i = O.n++;
  O.pos.set(p, i * 3); O.sc.set(s, i * 3); O.rot.set(r, i * 4); O.col.set(c, i * 3); O.op[i] = o;
}

function identity(S) {
  const O = makeOut(S.n);
  for (let i = 0; i < S.n; i++) push(O, S.pos.subarray(i * 3, i * 3 + 3), S.sc.subarray(i * 3, i * 3 + 3), S.rot.subarray(i * 4, i * 4 + 4), S.col.subarray(i * 3, i * 3 + 3), S.op[i]);
  return O;
}

function dissolve(S, C) {
  // The lower-left of the subject breaks into round drifting particles; the rest stays intact.
  // Background layers are left alone so the particles read against a calm backdrop.
  const O = makeOut(S.n);
  const p = [0, 0, 0], sc = [0, 0, 0];
  const ID = [1, 0, 0, 0];
  for (let i = 0; i < S.n; i++) {
    const x = S.pos[i * 3], y = S.pos[i * 3 + 1], z = S.pos[i * 3 + 2];
    const col = S.col.subarray(i * 3, i * 3 + 3);
    const keep = () => push(O, S.pos.subarray(i * 3, i * 3 + 3), S.sc.subarray(i * 3, i * 3 + 3), S.rot.subarray(i * 4, i * 4 + 4), col, S.op[i]);
    if (S.subj[i] < 0.5) { keep(); continue; }
    const xn = (x - C[0]) / (0.2 * U), yn = (y - C[1]) / (0.22 * U);
    const nz = fbm(x * 20 / U, y * 20 / U, z * 20 / U, 3);
    const field = 0.28 + 0.55 * (-xn) + 0.55 * (-yn) + 0.85 * (nz - 0.5);
    const s = smoothstep(0.5, 1.3, field);
    if (s <= 0.001) { keep(); continue; }
    // stochastic survival: far into the dissolve only a sparse set of particles remain
    if (hash(i, 7, 13) > 1 - 0.955 * smoothstep(0.05, 0.8, s)) continue;
    const e = Math.pow(s, 1.25);
    const nn = (k) => (vnoise(x * 11 / U, y * 11 / U, z * 11 / U, 11 + k) - 0.5) * 2;
    const dx = -0.8 + 1.1 * nn(0), dy = -0.45 + 1.1 * nn(1), dz = 0.05 + 0.8 * nn(2);
    const L = Math.hypot(dx, dy, dz) || 1;
    const dist = (0.04 + 0.42 * hash(i, 3, 5)) * e * U;
    p[0] = x + (dx / L) * dist; p[1] = y + (dy / L) * dist; p[2] = z + (dz / L) * dist;
    const a = S.sc[i * 3], b = S.sc[i * 3 + 1];
    const base = Math.sqrt(a * b) * (1.0 + 2.2 * s) * (0.55 + 0.95 * hash(i, 9, 1));
    sc[0] = sc[1] = sc[2] = base;
    push(O, p, sc, ID, col, S.op[i]);
  }
  return O;
}

function voxel(S, C) {
  const g = 0.0075 * U, gb = 0.035 * U; // subject / background grid size (metres)
  const map = new Map();
  for (let i = 0; i < S.n; i++) {
    const subj = S.subj[i] > 0.5;
    const gg = subj ? g : gb;
    const ix = Math.round(S.pos[i * 3] / gg), iy = Math.round(S.pos[i * 3 + 1] / gg), iz = Math.round(S.pos[i * 3 + 2] / gg);
    const key = (subj ? "s" : "b") + ix + "," + iy + "," + iz;
    let e = map.get(key);
    if (!e) { e = { ix, iy, iz, gg, subj, r: 0, g: 0, b: 0, o: 0, n: 0 }; map.set(key, e); }
    const w = S.op[i];
    e.r += S.col[i * 3] * w; e.g += S.col[i * 3 + 1] * w; e.b += S.col[i * 3 + 2] * w; e.o += w; e.n++;
  }
  const O = makeOut(map.size);
  const ID = [1, 0, 0, 0];
  const levels = 7;
  const post = (v, boost) => {
    v = (v - 0.5) * boost + 0.5;
    v = Math.min(1, Math.max(0, v));
    return Math.round(v * (levels - 1)) / (levels - 1);
  };
  for (const e of map.values()) {
    const w = e.o || 1;
    let r = e.r / w, gr = e.g / w, b = e.b / w;
    // saturation boost around luma, then posterise
    const l = 0.299 * r + 0.587 * gr + 0.114 * b;
    const sat = e.subj ? 1.25 : 1.0;
    r = l + (r - l) * sat; gr = l + (gr - l) * sat; b = l + (b - l) * sat;
    const bo = e.subj ? 1.08 : 1.0;
    const dim = e.subj ? 1 : 0.78;
    const col = [post(r * dim, bo), post(gr * dim, bo), post(b * dim, bo)];
    // falloff=0 (set on the renderer for this effect) makes each splat a flat disc of radius ~2.83 sigma
    const sg = e.gg * 0.25;
    push(O, [e.ix * e.gg, e.iy * e.gg, e.iz * e.gg], [sg, sg, sg], ID, col, 1);
  }
  return O;
}

// Fallback "strokes" for external clouds (no image to take structure from): elongate each splat
// along its own longest axis and add a little per-stroke colour jitter.
function strokesFallback(S) {
  const O = identity(S);
  for (let i = 0; i < O.n; i++) {
    const a = O.sc[i * 3], b = O.sc[i * 3 + 1], c = O.sc[i * 3 + 2];
    const m = Math.max(a, b, c), k = m === a ? 0 : m === b ? 1 : 2;
    for (let j = 0; j < 3; j++) O.sc[i * 3 + j] = j === k ? O.sc[i * 3 + j] * 3.0 : O.sc[i * 3 + j] * 0.85;
    const jit = (hash(i, 5, 5) - 0.5) * 0.12;
    for (let j = 0; j < 3; j++) O.col[i * 3 + j] = Math.min(1, Math.max(0, O.col[i * 3 + j] + jit));
  }
  return O;
}

// ------------------------------------------------------------------ build mesh
function toMesh(O) {
  const P = new THREE.Vector3(), Sc = new THREE.Vector3(), Q = new THREE.Quaternion(), Co = new THREE.Color();
  const mesh = new SplatMesh({
    maxSplats: O.n,
    constructSplats: (splats) => {
      for (let i = 0; i < O.n; i++) {
        P.set(O.pos[i * 3], O.pos[i * 3 + 1], O.pos[i * 3 + 2]);
        Sc.set(O.sc[i * 3], O.sc[i * 3 + 1], O.sc[i * 3 + 2]);
        Q.set(O.rot[i * 4 + 1], O.rot[i * 4 + 2], O.rot[i * 4 + 3], O.rot[i * 4]); // three: x,y,z,w
        Co.setRGB(O.col[i * 3], O.col[i * 3 + 1], O.col[i * 3 + 2], THREE.LinearSRGBColorSpace); // raw values, no conversion
        splats.pushSplat(P, Sc, Q, O.op[i], Co);
      }
    },
  });
  return mesh;
}

// ------------------------------------------------------------------ main
async function main() {
  let url = plyParam;
  const metaRes = await fetch(plyParam.replace(/(_strokes)?\.ply$/, ".json"));
  let meta = metaRes.ok ? await metaRes.json() : null;
  let S = null, C, camPos, fov = 50;

  if (!meta) {          // external cloud: fit mode
    S = await loadPly(plyParam, flip);
    const fit = fitCloud(S);
    C = fit.centre; U = Math.max(fit.radius, 1e-6) / 0.3;
    meta = { fit: true, fov: 50, radius: fit.radius };
    console.log("fit", JSON.stringify(fit), "n=", S.n);
  } else C = meta.centre;

  const strokesUrl = plyParam.replace(/(_strokes)?\.ply$/, "_strokes.ply");
  let mesh;
  if (effect === "strokes" && !meta.fit) mesh = new SplatMesh({ url: strokesUrl });
  else if (effect === "none" && !meta.fit) mesh = new SplatMesh({ url });
  else {
    if (!S) S = await loadPly(url);
    const O = effect === "dissolve" ? dissolve(S, C) : effect === "voxel" ? voxel(S, C) : effect === "strokes" ? strokesFallback(S) : identity(S);
    mesh = toMesh(O);
  }
  scene.add(mesh);
  await mesh.initialized;

  const qrig = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch * deg, yaw * deg, 0, "YXZ"));
  const Cv = new THREE.Vector3(...C);
  camera.quaternion.copy(qrig);
  if (meta.fit) {
    // camera on +z at a distance that frames the 95th-percentile sphere, then orbit about C
    const d = (meta.radius * 1.15 / Math.tan((meta.fov / 2) * deg)) * distMul;
    camera.position.copy(Cv).add(new THREE.Vector3(0, 0, d).applyQuaternion(qrig));
    camera.far = d * 20 + meta.radius * 20; camera.near = d * 0.01;
  } else {
    // rotate the original pinhole camera (at origin, looking -z) about the face centre
    camera.position.copy(Cv).sub(Cv.clone().applyQuaternion(qrig));
  }
  camera.zoom = zoom;
  camera.fov = meta.fov;
  camera.updateProjectionMatrix();

  let frames = 0;
  const shot = document.body.classList.contains("shot");
  const tick = () => {
    renderer.render(scene, camera);
    frames++;
    window.__frames = frames;
    if (frames > (shot ? 8 : 12) && !window.__ready) { window.__ready = true; say(`${effect} yaw=${yaw} pitch=${pitch}  n=${mesh.packedSplats?.numSplats ?? "?"}`); }
    // in screenshot mode pace the loop: software GL is slow and continuous frames starve the screenshot
    setTimeout(() => requestAnimationFrame(tick), shot ? 250 : 0);
  };
  requestAnimationFrame(tick);
}
main().catch((e) => { console.error(e); say("ERROR " + e.message); window.__error = String(e); });
