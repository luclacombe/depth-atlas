#version 300 es
precision highp float;
precision highp int;
// Compose (engine.md §6.5): C = lerp(A, X, α·m), with
//   chroma    X = (Y(A), CbCr(B)), full-range BT.601 (the JPEG form)
//   multiply  X = A ⊙ B
//   over      X = B
//   m = 1 | mask | 1 − mask  (where = all | subject | background), mask = T2.a, the raw mask
// A and B are the two layer targets, drawn bottom-up like the render target, so all three share gl_FragCoord. T2 is
// y-down (texel row 0 = image row 0), hence the flipped row.
uniform sampler2D uA;
uniform sampler2D uB;
uniform highp sampler2D uT2;
uniform int uMode;  // 0 chroma, 1 multiply, 2 over
uniform int uWhere; // 0 all, 1 subject, 2 background
uniform float uMix; // α
out vec4 fragColor;

const vec3 LUMA = vec3(0.299, 0.587, 0.114);

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec3 a = texelFetch(uA, p, 0).rgb;
  vec3 b = texelFetch(uB, p, 0).rgb;
  vec3 x;
  if (uMode == 0) {
    float y = dot(a, LUMA);
    float yb = dot(b, LUMA);
    float cb = (b.b - yb) / 1.772;
    float cr = (b.r - yb) / 1.402;
    x = vec3(y + 1.402 * cr, y - 0.344136 * cb - 0.714136 * cr, y + 1.772 * cb);
  } else if (uMode == 1) {
    x = a * b;
  } else {
    x = b;
  }
  x = clamp(x, 0.0, 1.0);
  int n = textureSize(uT2, 0).y;
  float mask = texelFetch(uT2, ivec2(p.x, n - 1 - p.y), 0).a;
  float m = uWhere == 0 ? 1.0 : uWhere == 1 ? mask : 1.0 - mask;
  fragColor = vec4(mix(a, x, uMix * m), 1.0);
}
