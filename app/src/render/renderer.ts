// WebGL2 renderer (docs/spec/effects.md §2). Implements the Renderer contract.
// Every render happens at REF_SIZE into an off-screen RGBA8 texture with mipmaps; the canvas, the avatar rail
// (toBitmap) and the export (exportPNG) are all downscales of that one image.
import type { RawSignals } from '@/core/signals';
import { REF_SIZE } from '@/core/signals';
import {
  WebGL2Unavailable,
  type CreateRenderer,
  type EffectId,
  type FieldGroup,
  type Params,
  type Renderer,
} from '@/core/renderer';
import { fragmentSource, shaderInputs, type UniformValue } from '@/effects/programs';
import blitFrag from './shaders/blit.frag.glsl?raw';
import fullscreenVert from './shaders/fullscreen.vert.glsl?raw';
import type { DeriveRequest, DeriveResponse } from './derive.worker';

const N = REF_SIZE;
const LEVELS = Math.log2(N) + 1;

type Packed = { size: number; t0: Float32Array; t1: Float32Array; t2: Float32Array };

interface Program {
  prog: WebGLProgram;
  uniforms: Map<string, WebGLUniformLocation | null>;
}

export interface RenderStats {
  deriveMs?: number;
  uploadMs?: number;
  subjectFallback?: boolean;
  backgroundFallback?: boolean;
}

/** Runs derive in a module worker. One request at a time is plenty (once per photo). */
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
        else p.reject(new Error(`derive failed: ${e.data.message}`));
      };
      this.worker.onerror = (e) => {
        for (const p of this.pending.values()) p.reject(new Error(`derive worker: ${e.message}`));
        this.pending.clear();
      };
    }
    return this.worker;
  }

  derive(raw: RawSignals): Promise<Extract<DeriveResponse, { ok: true }>> {
    const id = ++this.seq;
    const req: DeriveRequest = {
      id,
      raw: { size: raw.size, image: raw.image, depth: raw.depth, mask: raw.mask },
    };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (r: DeriveResponse) => void, reject });
      this.w.postMessage(req); // structured clone: a copy, never a transfer of the caller's buffers
    });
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

class GLRenderer implements Renderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly deriver = new DeriveClient();
  private programs = new Map<string, Program>();
  private blit: Program | undefined;
  private fieldTex: WebGLTexture[] = [];
  private target: WebGLTexture | null = null;
  private fbo: WebGLFramebuffer | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private packed: Packed | undefined;
  private last: { effect: EffectId; params: Params } | undefined;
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
    this.fieldTex = [];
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
      if (this.last) this.render(this.last.effect, this.last.params);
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

  /** GPU memory (~54 MB) is allocated on the first setSignals, not when the renderer is created. */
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
    // field textures: RGBA32F, NEAREST (only texelFetch reads them; float32 filtering would need an extension)
    this.fieldTex = [0, 1, 2].map(() => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, N, N);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    });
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
    const gl = this.gl;
    if (p.size !== N) throw new Error(`fields must be ${N}x${N}, got ${p.size}`);
    this.ensureTextures();
    [p.t0, p.t1, p.t2].forEach((data, i) => {
      gl.bindTexture(gl.TEXTURE_2D, this.fieldTex[i]);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, N, N, gl.RGBA, gl.FLOAT, data);
    });
  }

  async setSignals(raw: RawSignals): Promise<{ subjectFound: boolean }> {
    if (raw.size !== N) throw new Error(`RawSignals.size must be ${N}`);
    const res = await this.deriver.derive(raw);
    // derive's subject fallback (mask under 1% of the frame) is exactly "no subject found"
    const found = { subjectFound: !res.subjectFallback };
    if (this.disposed) return found;
    this.stats.deriveMs = res.ms;
    this.stats.subjectFallback = res.subjectFallback;
    this.stats.backgroundFallback = res.backgroundFallback;
    const t = performance.now();
    this.packed = { size: res.size, t0: res.t0, t1: res.t1, t2: res.t2 };
    this.rendered = false;
    this.pixels = undefined;
    // lost: webglcontextrestored uploads the cached fields
    if (!this.lost && !this.gl.isContextLost()) this.upload(this.packed);
    this.stats.uploadMs = performance.now() - t;
    return found;
  }

  // M5 contract stubs (engine.md §4.3): no look reads a field group until unit U4a builds them.
  async addFields(group: FieldGroup): Promise<void> {
    throw new Error(`field group ${group}: not built yet (M5 U4a)`);
  }

  hasFields(): boolean {
    return false;
  }

  render(effect: EffectId, params: Params): void {
    // throws EffectNotImplemented (or a bad-param error) before touching state
    const { variant, uniforms } = shaderInputs(effect, params);
    this.last = { effect, params: { ...params } };
    // The cached pixels belong to the previous look: drop them now, so an export while the context is lost
    // (render below returns early) fails instead of returning the old look.
    this.rendered = false;
    this.pixels = undefined;
    const gl = this.gl;
    // isContextLost: the context can be gone before the webglcontextlost event has run
    if (this.lost || this.disposed || !this.packed || gl.isContextLost()) return;

    let prog = this.programs.get(variant.key);
    if (!prog) {
      prog = this.makeProgram(fragmentSource(variant, N));
      this.programs.set(variant.key, prog);
    }

    // 1. effect at N x N into the off-screen target
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.viewport(0, 0, N, N);
    gl.useProgram(prog.prog);
    gl.bindVertexArray(this.vao);
    ['uT0', 'uT1', 'uT2'].forEach((name, i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, this.fieldTex[i]);
      gl.uniform1i(this.loc(prog, name), i);
    });
    for (const [name, v] of Object.entries(uniforms)) this.setUniform(prog, name, v);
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

  private setUniform(p: Program, name: string, v: UniformValue) {
    const gl = this.gl;
    const l = this.loc(p, name);
    if (l === null) return; // optimised out
    if (typeof v === 'boolean') gl.uniform1i(l, v ? 1 : 0);
    else if (typeof v === 'number') gl.uniform1f(l, v);
    else if (Array.isArray(v)) gl.uniform3f(l, v[0], v[1], v[2]);
    else gl.uniform1i(l, v.int);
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
      for (const t of this.fieldTex) gl.deleteTexture(t);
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
