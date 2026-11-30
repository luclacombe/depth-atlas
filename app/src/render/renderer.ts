// WebGL2 renderer (docs/spec/effects.md §2, engine.md §4.3). Implements the Renderer contract.
// Every render happens at REF_SIZE into an off-screen RGBA8 texture with mipmaps; the canvas, the avatar rail
// (toBitmap) and the export (exportPNG) are all downscales of that one image.
// Base textures T0 to T3 come with every photo (setSignals); field groups only when a look needs them (addFields).
import type { LookId } from '@/core/effects';
import {
  FieldsMissing,
  WebGL2Unavailable,
  type CreateRenderer,
  type FieldGroup,
  type FieldInputs,
  type Params,
  type Renderer,
} from '@/core/renderer';
import type { RawSignals } from '@/core/signals';
import { REF_SIZE } from '@/core/signals';
import { fragmentSource, programFor, shaderInputs, type UniformValue } from '@/effects/programs';
import type { DeriveRequest, DeriveResponse } from './derive-host';
import { CHANNELS, type GroupTextureFormat, type GroupTextureName } from './fields/types';
import blitFrag from './shaders/blit.frag.glsl?raw';
import fullscreenVert from './shaders/fullscreen.vert.glsl?raw';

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

class GLRenderer implements Renderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly deriver = new DeriveClient();
  private programs = new Map<string, Program>();
  private blit: Program | undefined;
  private baseTex: Bound[] = [];
  /** Field groups on the GPU for the current photo; none survive setSignals or a context loss. */
  private groups = new Map<FieldGroup, Bound[]>();
  /** Bumped by setSignals: a group computed for an older photo is dropped when it arrives. */
  private generation = 0;
  private target: WebGLTexture | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private packed: Packed | undefined;
  private last: { look: LookId; params: Params } | undefined;
  private rendered = false;
  private pixels: Uint8ClampedArray | undefined; // y-down RGBA of the last render (lazy)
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
    this.blit = undefined;
    this.baseTex = [];
    // Groups have no CPU copy (up to 84 MB for a rare event): render() throws FieldsMissing until the caller adds
    // them again (engine.md §4.3).
    this.groups.clear();
    this.target = this.fbo = this.vao = null;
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
      if (this.last && this.missing(this.last.look).length === 0)
        this.render(this.last.look, this.last.params);
      else this.rendered = false;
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
    if (this.target) return;
    const gl = this.gl;
    // off-screen target: RGBA8 at N with a full mip chain (trilinear downscale for the canvas)
    this.target = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.target);
    gl.texStorage2D(gl.TEXTURE_2D, LEVELS, gl.RGBA8, N, N);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.target, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost())
      throw new Error(`off-screen framebuffer incomplete: 0x${status.toString(16)}`);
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

  /** The look's field groups (LookInfo.fields) that are not on the GPU. */
  private missing(look: LookId): FieldGroup[] {
    return programFor(look).info.fields.filter((g) => !this.groups.has(g));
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
    this.pixels = undefined;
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
    const { variant, uniforms } = shaderInputs(look, params);
    // The cached pixels belong to the previous look: drop them now, so an export while the context is lost (render
    // returns early below) or while the look's groups are missing fails instead of returning the old look.
    this.rendered = false;
    this.pixels = undefined;
    const missing = this.missing(look);
    if (missing.length) throw new FieldsMissing(look, missing);
    this.last = { look, params: { ...params } };
    const gl = this.gl;
    // isContextLost: the context can be gone before the webglcontextlost event has run
    if (this.lost || this.disposed || !this.packed || gl.isContextLost()) return;

    let prog = this.programs.get(variant.key);
    if (!prog) {
      prog = this.makeProgram(fragmentSource(variant, N));
      this.programs.set(variant.key, prog);
    }

    // 1. the look at N x N into the off-screen target
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, N, N);
    gl.useProgram(prog.prog);
    gl.bindVertexArray(this.vao);
    // the base textures always, groups only for the looks that read them, each on its fixed unit
    const bound = [...this.baseTex, ...programFor(look).info.fields.flatMap((g) => this.groups.get(g)!)];
    for (const { name, tex } of bound) {
      gl.activeTexture(gl.TEXTURE0 + UNITS[name]);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(this.loc(prog, name), UNITS[name]);
    }
    for (const [name, v] of Object.entries(uniforms)) {
      const l = this.loc(prog, name);
      if (l !== null) applyUniform(gl, l, v); // null: optimised out
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // 2. mipmaps, then a trilinear downscale into the canvas
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.target);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    const blit = this.blit!;
    gl.useProgram(blit.prog);
    gl.uniform1i(this.loc(blit, 'uSrc'), 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);

    this.rendered = true;
    this.pixels = undefined;
  }

  /** RGBA8 of the last render, rows top-down (image order). */
  private readPixels(): Uint8ClampedArray {
    if (this.disposed) throw new Error('renderer disposed');
    if (this.pixels) return this.pixels; // read back from the current look, before any loss
    if (!this.rendered) throw new Error('nothing rendered yet');
    const gl = this.gl;
    // isContextLost: the webglcontextlost event comes later; until then readPixels would silently read nothing
    if (this.lost || gl.isContextLost()) throw new Error('WebGL context lost');
    const buf = new Uint8Array(N * N * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.readPixels(0, 0, N, N, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    // framebuffer row 0 = image row N - 1 (pixelIJ): flip to image order
    const out = new Uint8ClampedArray(N * N * 4);
    const row = N * 4;
    for (let y = 0; y < N; y++) out.set(buf.subarray((N - 1 - y) * row, (N - y) * row), y * row);
    this.pixels = out;
    return out;
  }

  async toBitmap(size: number): Promise<ImageBitmap> {
    const s = Math.max(1, Math.min(N, Math.round(size)));
    const img = new ImageData(this.readPixels().slice(), N, N);
    if (s === N) return createImageBitmap(img);
    return createImageBitmap(img, { resizeWidth: s, resizeHeight: s, resizeQuality: 'high' });
  }

  async exportPNG(size: number): Promise<Blob> {
    const s = Math.max(1, Math.min(N, Math.round(size)));
    const canvas = new OffscreenCanvas(s, s);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('2d canvas unavailable');
    if (s === N) {
      ctx.putImageData(new ImageData(this.readPixels().slice(), N, N), 0, 0); // exact pixels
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
      for (const p of this.programs.values()) gl.deleteProgram(p.prog);
      if (this.blit) gl.deleteProgram(this.blit.prog);
      for (const b of this.baseTex) gl.deleteTexture(b.tex);
      this.dropGroups();
      gl.deleteTexture(this.target);
      gl.deleteFramebuffer(this.fbo);
      gl.deleteVertexArray(this.vao);
    }
    this.programs.clear();
    this.packed = undefined;
    this.pixels = undefined;
  }
}

export const createRenderer: CreateRenderer = (canvas) => new GLRenderer(canvas);

/** Dev/test hook: the renderer's internal stats (derive and upload times, fallbacks). */
export function rendererStats(r: Renderer): RenderStats | undefined {
  return r instanceof GLRenderer ? r.stats : undefined;
}
