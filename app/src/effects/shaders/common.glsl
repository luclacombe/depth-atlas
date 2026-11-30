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

// Sub-samples X = i + s, Y = j + s, s in {0, 1/2} (moiré, bands). The lab upsamples fields 2x with cv2.resize
// INTER_LINEAR, which reads sub-sample X at texel coordinate t = clamp(X - 0.25, 0, N - 1), bilinearly. So the
// 2 x 2 sub-samples of pixel (i, j) only ever read the 3 x 3 texels around it, with fixed weights: s = 0 reads
// 0.25 * c[i - 1] + 0.75 * c[i], s = 1/2 reads 0.75 * c[i] + 0.25 * c[i + 1]. At the image edges the clamped
// neighbour (T0/T1/T2 clamp) equals the centre texel, which is exactly the clamped lookup. Effects that interpolate
// a composed quantity (moiré F, bands V) evaluate it once per texel, c[3 * ky + kx] at texel
// (i - 1 + kx, j - 1 + ky) = nbr(ij, 3 * ky + kx), and subsamples() returns it at SUB0..SUB3.
const vec2 SUB0 = vec2(0.0, 0.0);
const vec2 SUB1 = vec2(0.5, 0.0);
const vec2 SUB2 = vec2(0.0, 0.5);
const vec2 SUB3 = vec2(0.5, 0.5);
ivec2 nbr(ivec2 ij, int k) {
  return ij + ivec2(k % 3 - 1, k / 3 - 1);
}
vec4 subsamples(float c[9]) {
  // x first (per texel row j - 1, j, j + 1), then y: (row0 * (1 - wx) + ...) * (1 - wy) + row1 * wy
  vec3 x0 = vec3(c[0], c[3], c[6]) * 0.25 + vec3(c[1], c[4], c[7]) * 0.75; // s.x = 0
  vec3 x1 = vec3(c[1], c[4], c[7]) * 0.75 + vec3(c[2], c[5], c[8]) * 0.25; // s.x = 1/2
  return vec4(x0.x * 0.25 + x0.y * 0.75, x1.x * 0.25 + x1.y * 0.75, x0.y * 0.75 + x0.z * 0.25,
              x1.y * 0.75 + x1.z * 0.25);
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

// ---- line work (topo, scene lines): one sample per pixel, at the texel (effects.md §2) ----

// One axis of np.gradient: central difference inside, one-sided at the image border.
float grad1(float vm, float v0, float vp, int i) {
  if (i == 0) return vp - v0;
  if (i == N - 1) return v0 - vm;
  return (vp - vm) * 0.5;
}

// Line slope w = |dV/dx| + |dV/dy| + 1e-4 from the 4 neighbouring texels' V (left, right, up, down).
float slope(float v0, float vl, float vr, float vu, float vd, ivec2 ij) {
  return abs(grad1(vl, v0, vr, ij.x)) + abs(grad1(vu, v0, vd, ij.y)) + 1e-4;
}

// lines(v, width, majorEvery, minor, steep) (effects.md §3): anti-aliased lines at integer v, faded out where the
// surface is steep. Majors by round-half-even like numpy (roundEven; round() is implementation-defined at .5), and
// the "mod majorEvery" test in integers (a float mod can misjudge exact multiples).
float lines(float v, float w, float width, int majorEvery, float minor, float steep) {
  float rv = roundEven(v);
  float L = clamp(1.0 - abs(v - rv) / (w * width), 0.0, 1.0);
  L *= clamp((steep - w) / (0.5 * steep), 0.0, 1.0);
  if (majorEvery > 0 && abs(int(rv)) % majorEvery != 0) L *= minor;
  return L;
}

// Scene lines (effects.md §3), the background line work of bands and topo:
// vd = eqBg * 40 + detBg * 0.15 + 0.5, vl = lumBg * 14 + 0.5,
// scene = clamp(lines(vd, 1.0, 5, 0.7, 0.9) + 0.6 * lines(vl, 0.9, 0, -, 0.9), 0, 1).
vec2 sceneV(ivec2 p) {
  vec4 t = T1(p); // detail, eqBg, detBg, lumBg
  return vec2(t.y * 40.0 + t.z * 0.15 + 0.5, t.w * 14.0 + 0.5);
}
float sceneLines(ivec2 ij) {
  vec2 c = sceneV(ij);
  vec2 l = sceneV(ij - ivec2(1, 0));
  vec2 r = sceneV(ij + ivec2(1, 0));
  vec2 u = sceneV(ij - ivec2(0, 1));
  vec2 d = sceneV(ij + ivec2(0, 1));
  float Ld = lines(c.x, slope(c.x, l.x, r.x, u.x, d.x, ij), 1.0, 5, 0.7, 0.9);
  float Ll = lines(c.y, slope(c.y, l.y, r.y, u.y, d.y, ij), 0.9, 0, 0.0, 0.9);
  return clamp(Ld + 0.6 * Ll, 0.0, 1.0);
}
