// Moiré (docs/spec/effects.md §4.2). M1: style classic. M2 adds radial, rgb, dots, woven as #if branches.
// Phase F = Kb * depth + m15 * (Ks * eq + kd * detail), computed per texel and interpolated (m15 * eq is not
// linear, so F is interpolated, not its inputs). Coverage P at the 2 x 2 sub-samples, averaged; dimming, ink and
// colour once per pixel.
uniform float uLambda;
uniform float uKs;
uniform float uKd;
uniform float uKb;
uniform float uTilt;
uniform float uCosA;
uniform float uSinA;
uniform float uBgDim;
uniform bool uInkSolid;
uniform vec3 uInk0;
uniform vec3 uInk1;
uniform vec3 uInk2;
uniform float uInkMid;
uniform vec3 uBg;

float phaseTexel(ivec2 p) {
  vec4 a = T0(p); // depth, eq, m15, m08
  float detail = T1(p).x;
  return a.x * uKb + a.z * (a.y * uKs + detail * uKd);
}

float phaseAt(vec2 XY) {
  ivec2 p0;
  ivec2 p1;
  vec2 w;
  bilinearAt(XY, p0, p1, w);
  float r0 = phaseTexel(p0) * (1.0 - w.x) + phaseTexel(ivec2(p1.x, p0.y)) * w.x;
  float r1 = phaseTexel(ivec2(p0.x, p1.y)) * (1.0 - w.x) + phaseTexel(p1) * w.x;
  return r0 * (1.0 - w.y) + r1 * w.y;
}

#if STYLE_CLASSIC
// P = [sin(2 pi u / lambda) > 0] AND [sin(2 pi (u / lambda + v / lambda * tilt + F)) > 0]
float coverage(vec2 XY) {
  float u = XY.y * uCosA + XY.x * uSinA;
  float v = XY.x * uCosA - XY.y * uSinA;
  bool g1 = halfOnPeriod(u, uLambda);
  bool g2 = halfOn(u / uLambda + v / uLambda * uTilt + phaseAt(XY));
  return (g1 && g2) ? 1.0 : 0.0;
}
#endif

void main() {
  ivec2 ij = pixelIJ();
  vec2 base = vec2(ij);
  float P = 0.25 * (coverage(base) + coverage(base + vec2(0.5, 0.0)) + coverage(base + vec2(0.0, 0.5)) +
                    coverage(base + vec2(0.5, 0.5)));
  vec4 a = T0(ij);
  float dim = uBgDim + (1.0 - uBgDim) * a.z;
  vec3 ink = uInkSolid ? uInk0 : ramp3(a.y, uInk0, uInk1, uInk2, uInkMid);
  fragColor = vec4(comp(uBg, ink, P * dim), 1.0);
}
