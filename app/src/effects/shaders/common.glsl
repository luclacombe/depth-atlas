// Shared GLSL for every effect (docs/spec/effects.md §2-3). Prepended after the #version/precision header and the
// per-variant #defines. Fields are RGBA32F textures, read only with texelFetch (never filtered).
uniform highp sampler2D uT0; // depth, eq, m15, m08
uniform highp sampler2D uT1; // detail, eqBg, detBg, lumBg
uniform highp sampler2D uT2; // nx, ny, nz, mask
out vec4 fragColor;

// Pixel coordinates, y-down like the lab (row 0 = top): i = floor(x), j = N - 1 - floor(y).
// The off-screen target is drawn bottom-up, so its texel row 0 holds image row N - 1; the blit to the canvas
// and the readback in exportPNG account for that.
ivec2 pixelIJ() {
  return ivec2(int(floor(gl_FragCoord.x)), N - 1 - int(floor(gl_FragCoord.y)));
}
ivec2 clampIJ(ivec2 p) {
  return clamp(p, ivec2(0), ivec2(N - 1));
}
vec4 T0(ivec2 p) {
  return texelFetch(uT0, clampIJ(p), 0);
}
vec4 T1(ivec2 p) {
  return texelFetch(uT1, clampIJ(p), 0);
}
vec4 T2(ivec2 p) {
  return texelFetch(uT2, clampIJ(p), 0);
}

// The lab upsamples fields 2x with cv2.resize INTER_LINEAR, which puts sub-sample X = i + s at texel coordinate
// X - 0.25, clamped to [0, N - 1]. Returns the two texel indices per axis and the weight of the second.
void bilinearAt(vec2 XY, out ivec2 p0, out ivec2 p1, out vec2 w) {
  vec2 t = clamp(XY - 0.25, vec2(0.0), vec2(float(N - 1)));
  vec2 f = floor(t);
  p0 = ivec2(f);
  p1 = min(p0 + 1, ivec2(N - 1));
  w = t - f;
}

// comp(bg, ink, L, a) = mix(bg, ink, clamp(L, 0, 1) * a), written out as the lab computes it.
vec3 comp(vec3 bg, vec3 ink, float L, float a) {
  float t = clamp(L, 0.0, 1.0) * a;
  return bg * (1.0 - t) + ink * t;
}
vec3 comp(vec3 bg, vec3 ink, float L) {
  return comp(bg, ink, L, 1.0);
}

// Piecewise linear ramp with stops at 0, mid, 1 (np.interp, clamped outside).
vec3 ramp3(float t, vec3 c0, vec3 c1, vec3 c2, float mid) {
  if (t <= 0.0) return c0;
  if (t >= 1.0) return c2;
  if (t < mid) return c0 + (c1 - c0) / mid * t;
  return c1 + (c2 - c1) / (1.0 - mid) * (t - mid);
}

// finish(sub, back) = mix(back, sub, m08)
vec3 finish(vec3 sub, vec3 back, float m08) {
  return sub * m08 + back * (1.0 - m08);
}

// shade(n) = clamp(dot(n, normalize(-0.5, -0.6, 0.65)))
float shade(vec3 n) {
  return clamp(dot(n, normalize(vec3(-0.5, -0.6, 0.65))), 0.0, 1.0);
}

// [sin(2 pi x) > 0] in exact arithmetic: 0 < fract(x) < 0.5 (phase arguments reach ~1400 rad; sin of large
// arguments is reduced poorly on some GPUs).
bool halfOn(float x) {
  float f = fract(x);
  return f > 0.0 && f < 0.5;
}

// Same test for x = u / period, evaluated as a remainder so that samples exactly on a boundary (Y = 2.5k at
// period 5) are decided exactly even where the GPU's division is not correctly rounded.
bool halfOnPeriod(float u, float period) {
  float r = u - period * floor(u / period);
  if (r < 0.0) r += period;
  else if (r >= period) r -= period;
  return r > 0.0 && r < 0.5 * period;
}
