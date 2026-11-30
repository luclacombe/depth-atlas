// WebGL2 smoke test (foundation.md §5): catches SwiftShader / flag problems before the slower tests run.
// 1. a trivial shader renders a known colour; 2. an RGBA32F texture read with texelFetch comes back intact
// (the renderer's signal textures), drawn into an RGBA8 target.
import { expect, test } from '@playwright/test';

test('WebGL2 renders a known colour and reads RGBA32F with texelFetch', async ({ page }) => {
  await page.setContent('<canvas width="4" height="4"></canvas>');
  const out = await page.evaluate(() => {
    const canvas = document.querySelector('canvas')!;
    const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true });
    if (!gl) return { error: 'no webgl2' };
    const prog = (frag: string) => {
      const vs = gl.createShader(gl.VERTEX_SHADER)!;
      gl.shaderSource(
        vs,
        '#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.0-1.0,0,1);}',
      );
      gl.compileShader(vs);
      const fs = gl.createShader(gl.FRAGMENT_SHADER)!;
      gl.shaderSource(fs, frag);
      gl.compileShader(fs);
      if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS))
        throw new Error(gl.getShaderInfoLog(fs) ?? 'compile');
      const p = gl.createProgram()!;
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'link');
      return p;
    };
    const read = () => {
      const px = new Uint8Array(4 * 4 * 4);
      gl.readPixels(0, 0, 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return Array.from(px);
    };
    gl.viewport(0, 0, 4, 4);
    gl.useProgram(
      prog('#version 300 es\nprecision highp float;out vec4 o;void main(){o=vec4(0.2,0.4,0.6,1.0);}'),
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const solid = read();

    // 4x4 RGBA32F texture with values that do not survive 8-bit: read back through texelFetch and scaled.
    const vals = new Float32Array(4 * 4 * 4);
    for (let i = 0; i < 16; i++) vals.set([i / 15, 0.123456, 1000.5, -3.25], i * 4);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, 4, 4, 0, gl.RGBA, gl.FLOAT, vals);
    const p2 = prog(
      '#version 300 es\nprecision highp float;uniform highp sampler2D t;out vec4 o;void main(){' +
        'vec4 v=texelFetch(t,ivec2(gl_FragCoord.xy),0);' +
        'o=vec4(v.x,float(abs(v.y-0.123456)<1e-6),float(v.z==1000.5),float(v.w==-3.25));}',
    );
    gl.useProgram(p2);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    return { solid, fetched: read(), renderer: gl.getParameter(gl.RENDERER) as string };
  });
  expect(out.error).toBeUndefined();
  test.info().annotations.push({ type: 'renderer', description: out.renderer });
  for (let i = 0; i < 16; i++) expect(out.solid!.slice(i * 4, i * 4 + 4)).toEqual([51, 102, 153, 255]);
  // texel (x, y) with GL's y-up rows: readPixels row 0 is texture row 0.
  for (let i = 0; i < 16; i++) {
    expect(out.fetched![i * 4]).toBe(Math.round((i / 15) * 255));
    expect(out.fetched!.slice(i * 4 + 1, i * 4 + 4)).toEqual([255, 255, 255]);
  }
});
