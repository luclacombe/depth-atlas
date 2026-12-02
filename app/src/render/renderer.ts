// WebGL2 renderer (docs/spec/effects.md §2, engine.md §4.3). Implements the Renderer contract.
// Every render happens at REF_SIZE into an off-screen RGBA8 texture with mipmaps; the canvas, the avatar rail
// (toBitmap) and the export (exportPNG) are all downscales of that one image.
// Base textures T0 to T3 come with every photo (setSignals); field groups only when a look needs them (addFields).
// M8: render2 draws two looks into layer targets and mixes them into the same render target (engine.md §6.5);
// drawField shows one field through its own view target, leaving the last render alone (§4.4).
import type { LookId } from '@/core/effects';
import {
  BLEND_MODES,
  BLEND_WHERE,
  FIELD_VIEWS,
  FieldsMissing,
  WebGL2Unavailable,
  type Blend,
  type CreateEngineRenderer,
  type CreateRenderer,
  type EngineRenderer,
  type FieldGroup,
  type FieldInputs,
  type FieldView,
  type Layer,
  type Params,
  type Renderer,
} from '@/core/renderer';
import type { RawSignals } from '@/core/signals';
import { REF_SIZE } from '@/core/signals';
import { fragmentSource, programFor, shaderInputs, type UniformValue } from '@/effects/programs';
import type { DeriveRequest, DeriveResponse } from './derive-host';
import { CHANNELS, type GroupTextureFormat, type GroupTextureName } from './fields/types';
import blitFrag from './shaders/blit.frag.glsl?raw';
import composeFrag from './shaders/compose.frag.glsl?raw';
import fullscreenVert from './shaders/fullscreen.vert.glsl?raw';
import viewFrag from './shaders/view.frag.glsl?raw';

const N = REF_SIZE;
const LEVELS = Math.log2(N) + 1;

type SamplerName = 'uT0' | 'uT1' | 'uT2' | 'uT3' | GroupTextureName;
/** Texture units fixed by sampler name (engine.md §4.3; WebGL2 guarantees 16), so no look picks its own. */
export const UNITS: Record<SamplerName, number> = {
  uT0: 0,
  uT1: 1,
  uT2: 2,
  uT3: 3,
  uRelief: 4,
  uEdges: 5,
  uF0: 6,
  uF1: 7,
  uD0: 8,
  uD1: 9,
  uBlocks: 10,
  uTone: 11,
};

/** The compose pass reads the two layer targets on the units after the looks' (§6.5). */
const LAYER_UNITS = { a: 12, b: 13 } as const;

/** Where each field view reads and its colour map (engine.md §4.4); `group` when it needs a field group. */
export const VIEWS: Record<
  FieldView,
  { tex: SamplerName; group?: FieldGroup; map: 'grey' | 'rgb' | 'normals'; channel?: number }
> = {
  depth: { tex: 'uT0', map: 'grey', channel: 0 },
  eq: { tex: 'uT0', map: 'grey', channel: 1 },
  mask: { tex: 'uT2', map: 'grey', channel: 3 },
  normals: { tex: 'uT2', map: 'normals' },
  edges: { tex: 'uEdges', group: 'edges', map: 'grey', channel: 0 },
  dino: { tex: 'uD0', group: 'dino', map: 'rgb' },
  spectrum: { tex: 'uF1', group: 'fourier', map: 'grey', channel: 3 },
};
const MAPS = { grey: 0, rgb: 1, normals: 2 } as const;

/**
 * FieldsMissing for the first look, in order, that reads a group `has` says is missing (render checks its look,
 * render2 A then B), or undefined. Exported for its unit test.
 */
export function missingFields(
  looks: { id: LookId; fields: FieldGroup[] }[],
  has: (g: FieldGroup) => boolean,
): FieldsMissing | undefined {
  for (const { id, fields } of looks) {
    const missing = fields.filter((g) => !has(g));
    if (missing.length) return new FieldsMissing(id, missing);
  }
  return undefined;
}

/** Throws unless the compose pass knows the blend (it comes from the UI or a URL), before touching state. */
export function checkBlend(b: Blend): void {
  if (!BLEND_MODES.includes(b.mode)) throw new Error(`blend mode: ${String(b.mode)}`);
  if (!BLEND_WHERE.includes(b.where)) throw new Error(`blend where: ${String(b.where)}`);
  if (!(b.mix >= 0 && b.mix <= 1)) throw new Error(`blend mix: ${b.mix} is not in 0..1`);
}

/** The base textures, in Packed order: T0 to T2 RGBA32F (effects.md §1), T3 RG32F (lumN, ds). */
const BASE: { name: SamplerName; format: GroupTextureFormat }[] = [
  { name: 'uT0', format: 'RGBA32F' },
  { name: 'uT1', format: 'RGBA32F' },
  { name: 'uT2', format: 'RGBA32F' },
  { name: 'uT3', format: 'RG32F' },
];

/** CPU copies of the base textures (58.7 MB), kept to rebuild them after a context loss. */
type Packed = { size: number; data: [Float32Array, Float32Array, Float32Array, Float32Array] };
type DeriveOk<T extends DeriveRequest['type']> = Extract<DeriveResponse, { ok: true; type: T }>;
type Bound = { name: SamplerName; tex: WebGLTexture };
/** An RGBA8 texture at N and the framebuffer that draws into it. */
type Target = { tex: WebGLTexture; fbo: WebGLFramebuffer };
/** What the render target holds: one look, or C of a compose (replayed after a context loss). */
type Drawn = { a: Layer; b?: undefined } | { a: Layer; b: Layer; blend: Blend };
/** The images toBitmap can read: C (the render target) or, after render2, a layer target. */
type Plane = 'c' | 'a' | 'b';

interface Program {
  prog: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

export interface RenderStats {
  deriveMs?: number;
  uploadMs?: number;
  /** Worker time of the last addFields of each group. */
  groupMs?: Partial<Record<FieldGroup, number>>;
  subjectFallback?: boolean;
  backgroundFallback?: boolean;
}

/** Runs derive and the field groups in a module worker, which keeps the current photo's GroupFields. The worker
 * handles requests in the order they were sent, so a group asked for after setSignals is computed on that photo. */
class DeriveClient {
  private worker: Worker | undefined;
  private seq = 0;
  private pending = new Map<number, { resolve: (r: DeriveResponse) => void; reject: (e: Error) => void }>();

  private get w(): Worker {
    if (!this.worker) {
      this.worker = new Worker(new URL('./derive.worker.ts', import.meta.url), {
        type: 'module',
        name: 'derive',
      });
      this.worker.onmessage = (e: MessageEvent<DeriveResponse>) => {
        const p = this.pending.get(e.data.id);
        if (!p) return;
        this.pending.delete(e.data.id);
        if (e.data.ok) p.resolve(e.data);
        else p.reject(new Error(`derive worker: ${e.data.message}`));
      };
      this.worker.onerror = (e) => {
        for (const p of this.pending.values()) p.reject(new Error(`derive worker: ${e.message}`));
        this.pending.clear();
      };
    }
    return this.worker;
  }

  private send<T extends DeriveRequest['type']>(req: DeriveRequest & { type: T }): Promise<DeriveOk<T>> {
    return new Promise((resolve, reject) => {
      // replies are matched by id, so the reply to a T request is a T reply
      this.pending.set(req.id, { resolve: resolve as (r: DeriveResponse) => void, reject });
      this.w.postMessage(req); // structured clone: a copy, never a transfer of the caller's buffers
    });
  }

  derive(raw: RawSignals) {
    const { size, image, depth, mask } = raw;
    return this.send({ id: ++this.seq, type: 'derive', raw: { size, image, depth, mask } });
  }

  group(group: FieldGroup, input: FieldInputs[FieldGroup]) {
    return this.send({ id: ++this.seq, type: 'group', group, input });
  }

  dispose() {
    this.worker?.terminate();
    this.worker = undefined;
    for (const p of this.pending.values()) p.reject(new Error('renderer disposed'));
    this.pending.clear();
  }
}

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('createShader failed');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`shader compile failed: ${log}`);
  }
  return sh;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const prog = gl.createProgram();
  if (!prog) throw new Error('createProgram failed');
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(prog, v);
  gl.attachShader(prog, f);
  gl.linkProgram(prog);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`program link failed: ${gl.getProgramInfoLog(prog)}`);
  }
  return prog;
}

/** Sets one uniform. Exported for its unit test (a fake gl records the calls). */
export function applyUniform(
  gl: Pick<WebGL2RenderingContext, 'uniform1i' | 'uniform1f' | 'uniform3f' | 'uniform4fv'>,
  l: WebGLUniformLocation,
  v: UniformValue,
) {
  if (typeof v === 'boolean') gl.uniform1i(l, v ? 1 : 0);
  else if (typeof v === 'number') gl.uniform1f(l, v);
  else if (Array.isArray(v)) gl.uniform3f(l, v[0], v[1], v[2]);
  else if ('vec4' in v) {
    if (v.vec4.length % 4 !== 0) throw new Error(`vec4 array uniform: ${v.vec4.length} values`);
    gl.uniform4fv(l, new Float32Array(v.vec4)); // element 0's location sets the elements after it too
  } else gl.uniform1i(l, v.int);
}

/** An immutable float32 texture, NEAREST (only texelFetch reads it; filtering float32 needs an extension). */
function floatTexture(gl: WebGL2RenderingContext, format: GroupTextureFormat, size: number): WebGLTexture {
  const internal = { R32F: gl.R32F, RG32F: gl.RG32F, RGBA32F: gl.RGBA32F }[format];
  const t = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texStorage2D(gl.TEXTURE_2D, 1, internal, size, size);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  return t;
}

function uploadFloat(
  gl: WebGL2RenderingContext,
  t: WebGLTexture,
  format: GroupTextureFormat,
  size: number,
  data: Float32Array,
) {
  const layout = { R32F: gl.RED, RG32F: gl.RG, RGBA32F: gl.RGBA }[format];
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, size, size, layout, gl.FLOAT, data);
}

/** An RGBA8 texture at N with `levels` mip levels (1: none) and its framebuffer. */
function makeTarget(gl: WebGL2RenderingContext, levels: number): Target {
  const tex = gl.createTexture()!;
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, N, N);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, levels > 1 ? gl.LINEAR : gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const fbo = gl.createFramebuffer()!;
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost())
    throw new Error(`off-screen framebuffer incomplete: 0x${status.toString(16)}`);
  return { tex, fbo };
}

class GLRenderer implements EngineRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly deriver = new DeriveClient();
  private programs = new Map<string, Program>();
  private blit: Program | undefined;
  private viewProgram: Program | undefined; // M8 passes, compiled on first use
  private composeProgram: Program | undefined;
  private baseTex: Bound[] = [];
  /** Field groups on the GPU for the current photo; none survive setSignals or a context loss. */
  private groups = new Map<FieldGroup, Bound[]>();
  /** Bumped by setSignals: a group computed for an older photo is dropped when it arrives. */
  private generation = 0;
  private main: Target | null = null; // the render target: the last render, or C of the last render2
  // M8, each created on first use (14 MB): the field view target (with mips, as main) and A and B of render2
  private view: Target | null = null;
  private layers: { a: Target; b: Target } | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private packed: Packed | undefined;
  private last: Drawn | undefined;
  private rendered = false;
  /** y-down RGBA of the last render's images (lazy); kept through a context loss so export still works. */
  private pixels: Partial<Record<Plane, Uint8ClampedArray>> = {};
  private lost = false;
  private disposed = false;
  readonly stats: RenderStats = {};

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new WebGL2Unavailable();
    this.gl = gl;
    canvas.addEventListener('webglcontextlost', this.onLost);
    canvas.addEventListener('webglcontextrestored', this.onRestored);
    this.initGL();
  }

  private onLost = (e: Event) => {
    e.preventDefault(); // allows the browser to restore the context
    this.lost = true;
    this.programs.clear();
    this.blit = this.viewProgram = this.composeProgram = undefined;
    this.baseTex = [];
    // Groups have no CPU copy (up to 84 MB for a rare event): render() throws FieldsMissing until the caller adds
    // them again (engine.md §4.3).
    this.groups.clear();
    this.main = this.view = this.layers = null;
    this.vao = null;
  };

  private onRestored = () => {
    if (this.disposed) return;
    this.lost = false;
    // An event handler: nothing up the stack can catch a throw here (a failed compile of the replayed look, a
    // second loss mid-restore). Log it; the next render() call tries again and reports its own error.
    try {
      this.initGL();
      if (this.packed) this.upload(this.packed);
      // A look that reads field groups waits for the caller to add them again (the caller listens for
      // webglcontextrestored too); until it renders, the new target is empty, so only pixels read back before the
      // loss can be exported.
      const last = this.last;
      if (!last || this.missing(last.b ? [last.a.look, last.b.look] : [last.a.look])) this.rendered = false;
      else if (last.b) this.render2(last.a, last.b, last.blend);
      else this.render(last.a.look, last.a.params);
    } catch (err) {
      console.error('WebGL context restore failed', err);
    }
  };

  private initGL() {
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.pixelStorei(gl.PACK_ALIGNMENT, 4);
    this.vao = gl.createVertexArray();
    this.blit = this.makeProgram(blitFrag);
  }

  /** GPU memory (64 MB: T0 to T3 and the target) is allocated on the first setSignals, not at creation. */
  private ensureTextures() {
    if (this.main) return;
    const gl = this.gl;
    // off-screen target: RGBA8 at N with a full mip chain (trilinear downscale for the canvas)
    this.main = makeTarget(gl, LEVELS);
    this.baseTex = BASE.map(({ name, format }) => ({ name, tex: floatTexture(gl, format, N) }));
  }

  private makeProgram(fragment: string): Program {
    const prog = link(this.gl, fullscreenVert, fragment);
    return { prog, uniforms: new Map() };
  }

  private loc(p: Program, name: string): WebGLUniformLocation | null {
    if (!p.uniforms.has(name)) p.uniforms.set(name, this.gl.getUniformLocation(p.prog, name));
    return p.uniforms.get(name) ?? null;
  }

  private upload(p: Packed) {
    if (p.size !== N) throw new Error(`fields must be ${N}x${N}, got ${p.size}`);
    this.ensureTextures();
    BASE.forEach(({ format }, i) => uploadFloat(this.gl, this.baseTex[i].tex, format, N, p.data[i]));
  }

  private dropGroups() {
    if (!this.gl.isContextLost())
      for (const bound of this.groups.values()) for (const b of bound) this.gl.deleteTexture(b.tex);
    this.groups.clear();
  }

  /** FieldsMissing for the first of these looks that reads a group not on the GPU (LookInfo.fields). */
  private missing(looks: LookId[]): FieldsMissing | undefined {
    return missingFields(
      looks.map((l) => programFor(l).info),
      (g) => this.groups.has(g),
    );
  }

  /** No photo yet, the context lost or the renderer disposed: nothing can be drawn. */
  private cannotDraw(): boolean {
    // isContextLost: the context can be gone before the webglcontextlost event has run
    return this.lost || this.disposed || !this.packed || this.gl.isContextLost();
  }

  async setSignals(raw: RawSignals): Promise<{ subjectFound: boolean }> {
    if (this.disposed) throw new Error('renderer disposed');
    if (raw.size !== N) throw new Error(`RawSignals.size must be ${N}`);
    // a new photo or mask: every group belongs to the old one
    this.generation++;
    this.dropGroups();
    const res = await this.deriver.derive(raw);
    // derive's subject fallback (mask under 1% of the frame) is exactly "no subject found"
    const found = { subjectFound: !res.subjectFallback };
    if (this.disposed) return found;
    this.stats.deriveMs = res.ms;
    this.stats.subjectFallback = res.subjectFallback;
    this.stats.backgroundFallback = res.backgroundFallback;
    const t = performance.now();
    this.packed = { size: res.size, data: [res.t0, res.t1, res.t2, res.t3] };
    this.rendered = false;
    this.pixels = {};
    // lost: webglcontextrestored uploads the cached fields
    if (!this.lost && !this.gl.isContextLost()) this.upload(this.packed);
    this.stats.uploadMs = performance.now() - t;
    return found;
  }

  /**
   * Derives one group in the worker (for the photo of the latest setSignals) and uploads it. Resolves without
   * uploading when the result is stale (setSignals ran since; hasFields stays false, so render() throws
   * FieldsMissing and the caller prepares again) or the group is already there. Rejects while the context is lost,
   * so a caller does not recompute the group in a loop: it prepares again after webglcontextrestored.
   */
  async addFields<G extends FieldGroup>(group: G, input: FieldInputs[G]): Promise<void> {
    if (this.disposed) throw new Error('renderer disposed');
    if (this.groups.has(group)) return;
    const generation = this.generation;
    const res = await this.deriver.group(group, input);
    if (generation !== this.generation || this.disposed || this.groups.has(group)) return;
    this.stats.groupMs = { ...this.stats.groupMs, [group]: res.ms };
    if (this.lost || this.gl.isContextLost()) throw new Error('WebGL context lost');
    for (const t of res.textures) {
      const want = t.size * t.size * CHANNELS[t.format];
      if (t.data.length !== want)
        throw new Error(`${group}: ${t.name} has ${t.data.length} values, not ${want}`);
    }
    this.groups.set(
      group,
      res.textures.map((t) => {
        const tex = floatTexture(this.gl, t.format, t.size);
        uploadFloat(this.gl, tex, t.format, t.size, t.data);
        return { name: t.name, tex };
      }),
    );
  }

  hasFields(group: FieldGroup): boolean {
    return this.groups.has(group);
  }

  render(look: LookId, params: Params): void {
    // throws EffectNotImplemented (or a bad-param error) before touching state
    const input = shaderInputs(look, params);
    // The cached pixels belong to the previous look: drop them now, so an export while the context is lost (render
    // returns early below) or while the look's groups are missing fails instead of returning the old look.
    this.rendered = false;
    this.pixels = {};
    const missing = this.missing([look]);
    if (missing) throw missing;
    this.last = { a: { look, params: { ...params } } };
    if (this.cannotDraw()) return;
    // the look at N x N into the off-screen target, then into the canvas
    this.bindLooks([look]);
    this.drawLook(input, this.main!);
    this.present(this.main!);
    this.rendered = true;
  }

  render2(a: Layer, b: Layer, blend: Blend): void {
    // bad params or a bad blend throw before touching state, as in render
    const inputs = [shaderInputs(a.look, a.params), shaderInputs(b.look, b.params)];
    checkBlend(blend);
    this.rendered = false;
    this.pixels = {};
    const missing = this.missing([a.look, b.look]);
    if (missing) throw missing;
    this.last = {
      a: { ...a, params: { ...a.params } },
      b: { ...b, params: { ...b.params } },
      blend: { ...blend },
    };
    if (this.cannotDraw()) return;
    const gl = this.gl;
    // no mips: the compose pass and the readback read them texel for texel
    this.layers ??= { a: makeTarget(gl, 1), b: makeTarget(gl, 1) };
    // 1. A and B into their layer targets, the union of their groups bound on the fixed units
    this.bindLooks([a.look, b.look]);
    this.drawLook(inputs[0], this.layers.a);
    this.drawLook(inputs[1], this.layers.b);
    // 2. C = lerp(A, X, α·m) into the render target; T2 (the mask) is still bound on its unit
    const prog = (this.composeProgram ??= this.makeProgram(composeFrag));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.main!.fbo);
    gl.viewport(0, 0, N, N);
    gl.useProgram(prog.prog);
    gl.bindVertexArray(this.vao);
    for (const k of ['a', 'b'] as const) {
      gl.activeTexture(gl.TEXTURE0 + LAYER_UNITS[k]);
      gl.bindTexture(gl.TEXTURE_2D, this.layers[k].tex);
    }
    gl.uniform1i(this.loc(prog, 'uA'), LAYER_UNITS.a);
    gl.uniform1i(this.loc(prog, 'uB'), LAYER_UNITS.b);
    gl.uniform1i(this.loc(prog, 'uT2'), UNITS.uT2);
    gl.uniform1i(this.loc(prog, 'uMode'), BLEND_MODES.indexOf(blend.mode));
    gl.uniform1i(this.loc(prog, 'uWhere'), BLEND_WHERE.indexOf(blend.where));
    gl.uniform1f(this.loc(prog, 'uMix'), blend.mix);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // 3. into the canvas
    this.present(this.main!);
    this.rendered = true;
  }

  drawField(view: FieldView): boolean {
    const src = this.viewSource(view);
    if (!src) return false;
    const v = VIEWS[view];
    const gl = this.gl;
    this.view ??= makeTarget(gl, LEVELS);
    const prog = (this.viewProgram ??= this.makeProgram(viewFrag));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.view.fbo);
    gl.viewport(0, 0, N, N);
    gl.useProgram(prog.prog);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0 + UNITS[v.tex]);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.uniform1i(this.loc(prog, 'uField'), UNITS[v.tex]);
    gl.uniform1i(this.loc(prog, 'uMap'), MAPS[v.map]);
    gl.uniform1i(this.loc(prog, 'uChannel'), v.channel ?? 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.present(this.view);
    return true;
  }

  fieldViews(): FieldView[] {
    return FIELD_VIEWS.filter((v) => this.viewSource(v) !== undefined);
  }

  /** The texture a view reads, or undefined when it cannot draw now (no photo, context lost, its group missing). */
  private viewSource(view: FieldView): WebGLTexture | undefined {
    if (this.cannotDraw()) return undefined;
    const { tex, group } = VIEWS[view];
    const bound = group ? this.groups.get(group) : this.baseTex;
    return bound?.find((b) => b.name === tex)?.tex;
  }

  /** Binds the base textures and every group the looks read, each on its fixed unit (engine.md §4.3). */
  private bindLooks(looks: LookId[]) {
    const gl = this.gl;
    const groups = new Set(looks.flatMap((l) => programFor(l).info.fields));
    for (const { name, tex } of [...this.baseTex, ...[...groups].flatMap((g) => this.groups.get(g)!)]) {
      gl.activeTexture(gl.TEXTURE0 + UNITS[name]);
      gl.bindTexture(gl.TEXTURE_2D, tex);
    }
  }

  /** One look at N x N into `target`, its textures already bound (bindLooks). */
  private drawLook({ variant, uniforms }: ReturnType<typeof shaderInputs>, target: Target) {
    const gl = this.gl;
    let prog = this.programs.get(variant.key);
    if (!prog) {
      prog = this.makeProgram(fragmentSource(variant, N));
      this.programs.set(variant.key, prog);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.viewport(0, 0, N, N);
    gl.useProgram(prog.prog);
    gl.bindVertexArray(this.vao);
    // each sampler the look declares on its fixed unit (a sampler it does not declare has no location)
    for (const name of Object.keys(UNITS) as SamplerName[]) {
      const l = this.loc(prog, name);
      if (l !== null) gl.uniform1i(l, UNITS[name]);
    }
    for (const [name, v] of Object.entries(uniforms)) {
      const l = this.loc(prog, name);
      if (l !== null) applyUniform(gl, l, v); // null: optimised out
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Mipmaps of a target, then a trilinear downscale of it into the canvas. */
  private present(t: Target) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    const blit = this.blit!;
    gl.useProgram(blit.prog);
    gl.bindVertexArray(this.vao);
    gl.uniform1i(this.loc(blit, 'uSrc'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  /** RGBA8 of one image of the last render, rows top-down (image order). */
  private readPixels(image: Plane): Uint8ClampedArray {
    if (this.disposed) throw new Error('renderer disposed');
    const cached = this.pixels[image];
    if (cached) return cached; // read back from the current render, before any loss
    if (!this.rendered) throw new Error('nothing rendered yet');
    if (image !== 'c' && !this.last?.b) throw new Error(`layer ${image}: the last render was not a render2`);
    const gl = this.gl;
    // isContextLost: the webglcontextlost event comes later; until then readPixels would silently read nothing
    if (this.lost || gl.isContextLost()) throw new Error('WebGL context lost');
    const target = image === 'c' ? this.main! : this.layers![image];
    const buf = new Uint8Array(N * N * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.fbo);
    gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // framebuffer row 0 = image row N - 1 (pixelIJ): flip to image order
    const out = new Uint8ClampedArray(N * N * 4);
    const row = N * 4;
    for (let y = 0; y < N; y++) out.set(buf.subarray((N - 1 - y) * row, (N - y) * row), y * row);
    this.pixels[image] = out;
    return out;
  }

  async toBitmap(size: number, layer?: 'a' | 'b'): Promise<ImageBitmap> {
    const s = Math.max(1, Math.min(N, Math.round(size)));
    const img = new ImageData(this.readPixels(layer ?? 'c').slice(), N, N);
    if (s === N) return createImageBitmap(img);
    return createImageBitmap(img, { resizeWidth: s, resizeHeight: s, resizeQuality: 'high' });
  }

  async exportPNG(size: number): Promise<Blob> {
    const s = Math.max(1, Math.min(N, Math.round(size)));
    const canvas = new OffscreenCanvas(s, s);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d canvas unavailable');
    if (s === N) {
      ctx.putImageData(new ImageData(this.readPixels('c').slice(), N, N), 0, 0); // exact pixels
    } else {
      const bmp = await this.toBitmap(s);
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
    }
    return canvas.convertToBlob({ type: 'image/png' });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.deriver.dispose();
    const gl = this.gl;
    this.canvas.removeEventListener('webglcontextlost', this.onLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    if (!gl.isContextLost()) {
      for (const p of [...this.programs.values(), this.blit, this.viewProgram, this.composeProgram])
        if (p) gl.deleteProgram(p.prog);
      for (const b of this.baseTex) gl.deleteTexture(b.tex);
      this.dropGroups();
      for (const t of [this.main, this.view, this.layers?.a, this.layers?.b])
        if (t) {
          gl.deleteTexture(t.tex);
          gl.deleteFramebuffer(t.fbo);
        }
      gl.deleteVertexArray(this.vao);
    }
    this.programs.clear();
    this.packed = undefined;
    this.pixels = {};
  }
}

export const createRenderer: CreateEngineRenderer = (canvas) => new GLRenderer(canvas);
createRenderer satisfies CreateRenderer; // the v0 UI takes it as a plain Renderer

/** Dev/test hook: the renderer's internal stats (derive and upload times, fallbacks). */
export function rendererStats(r: Renderer): RenderStats | undefined {
  return r instanceof GLRenderer ? r.stats : undefined;
}
