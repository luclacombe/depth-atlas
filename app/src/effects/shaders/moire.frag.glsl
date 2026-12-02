// Moiré (docs/spec/effects.md §4.2): one program per style, STYLE_CLASSIC / _RADIAL / _RGB / _DOTS / _WOVEN /
// _FRINGES (exactly one is 1). Phase F = Kb * depth + m15 * (Ks * eq + kd * detail), composed per texel and interpolated
// (m15 * eq is not linear, so F is interpolated, not its inputs). Pattern coverage P at the 2 x 2 sub-samples,
// averaged; dimming, ink and colour once per pixel. Gratings test [0 < fract(x) < 0.5] instead of sin(2 pi x) > 0
// (identical in exact arithmetic; see halfOn / halfOnPeriod).
uniform float uLambda;
uniform float uKs;
uniform float uKd;
uniform float uKb;
uniform float uTilt; // classic, rgb, woven, fringes
uniform float uCosA; // classic, fringes
uniform float uSinA; // classic, fringes
uniform float uBgDim; // classic, radial, fringes
uniform bool uInkSolid; // classic, radial, fringes
uniform vec3 uInk0; // classic, radial, dots, woven, fringes
uniform vec3 uInk1; // classic, radial and fringes with ramp ink, woven
uniform vec3 uInk2; // classic, radial, fringes (ramp ink)
uniform float uInkMid; // classic, radial, fringes (ramp ink)
uniform vec3 uBg;

// F at a texel, split as F = A + B with A = Kb * depth and B = m15 * (Ks * eq + kd * detail): rgb bends B per
// channel (F_k = A + B * s_k).
vec2 phaseParts(ivec2 p) {
  vec4 a = T0(p); // depth, eq, m15, m08
  return vec2(a.x * uKb, a.z * (a.y * uKs + T1(p).x * uKd));
}

// Classic grating at angle (c, s) = (cos, sin): u = Y cos + X sin, v = X cos - Y sin,
// P = [sin(2 pi u / lambda) > 0] AND [sin(2 pi (u / lambda + v / lambda * tilt + F)) > 0].
float grating(vec2 XY, float F, float c, float s, float tilt) {
  float u = XY.y * c + XY.x * s;
  float v = XY.x * c - XY.y * s;
  return (halfOnPeriod(u, uLambda) && halfOn(u / uLambda + v / uLambda * tilt + F)) ? 1.0 : 0.0;
}

#if STYLE_RADIAL
// r = |(X, Y) - (N/2, N/2)|; P = [sin(2 pi r / lambda) > 0] AND [sin(2 pi (r / lambda + F)) > 0].
// Sub-samples exactly on a ring boundary (r = m * lambda / 2: the centre row and column, and Pythagorean points)
// are off in exact arithmetic, but a GPU sqrt can land an ulp either side. r^2 is exact in float32 (d is a multiple
// of 1/2 below 512), so those samples are found by comparing squares instead.
float radial(vec2 XY, float F) {
  vec2 d = XY - vec2(0.5 * float(N));
  float r2 = dot(d, d);
  float r = sqrt(r2);
  float h = 0.5 * uLambda;
  float b = floor(r / h + 0.5) * h; // nearest boundary
  bool onBoundary = b * b == r2;
  return (!onBoundary && halfOnPeriod(r, uLambda) && halfOn(r / uLambda + F)) ? 1.0 : 0.0;
}
#endif

#if STYLE_FRINGES
// Mostly the beat between two gratings, a hint of the carrier (looks.md §3.7, lab moire4.fringes). With u, v as in
// grating(): p = (0.5 + 0.5 sin(2 pi a)) (0.5 + 0.5 sin(2 pi (a + b))), a = u / lambda, b = v / lambda * tilt + F.
// The lab blurs p by 0.7 lambda, which leaves only its difference term, 0.25 + 0.125 cos(2 pi b), so the beat is
// that term, with no blur. sin takes fract of its argument first (the arguments reach ~1400 rad).
const float TWO_PI = 6.283185307179586;
float sinCycles(float x) {
  return sin(TWO_PI * fract(x));
}
float fringes(vec2 XY, float F) {
  float u = XY.y * uCosA + XY.x * uSinA;
  float v = XY.x * uCosA - XY.y * uSinA;
  float a = u / uLambda;
  float b = v / uLambda * uTilt + F;
  float p = (0.5 + 0.5 * sinCycles(a)) * (0.5 + 0.5 * sinCycles(a + b));
  float beat = clamp(2.6 * (0.25 + 0.125 * cos(TWO_PI * fract(b))), 0.0, 1.0);
  return 0.75 * beat + 0.25 * p;
}
#endif

#if STYLE_DOTS
// Two dot screens: d1 = |fract((X, Y) / lambda) - 0.5|^2 < 0.05; the second rotated by 3 deg and shifted by 0.5 F.
const float COS3 = 0.9986295347545738;
const float SIN3 = 0.052335956242943835;
float dots(vec2 XY, float F) {
  vec2 q1 = fract(XY / uLambda) - 0.5;
  vec2 r = vec2(XY.x * COS3 - XY.y * SIN3, XY.x * SIN3 + XY.y * COS3);
  vec2 q2 = fract(r / uLambda + F * 0.5) - 0.5;
  return (dot(q1, q1) < 0.05 || dot(q2, q2) < 0.05) ? 1.0 : 0.0;
}
#endif

#if STYLE_RGB
// Three classic gratings at 0, 60, 120 deg, bent by s = 1, 1.2, 1.4, one per channel.
const float SIN60 = 0.8660254037844386;
vec3 rgb(vec2 XY, float A, float B) {
  return vec3(grating(XY, A + B, 1.0, 0.0, uTilt), grating(XY, A + B * 1.2, 0.5, SIN60, uTilt),
              grating(XY, A + B * 1.4, -0.5, SIN60, uTilt));
}
#endif

void main() {
  ivec2 ij = pixelIJ();
  vec2 base = vec2(ij);
  vec4 t0 = T0(ij);
  float eq = t0.y;
  float m15 = t0.z;

  float fa[9];
  float fb[9];
  for (int k = 0; k < 9; k++) {
    vec2 ab = phaseParts(nbr(ij, k));
    fa[k] = ab.x;
    fb[k] = ab.y;
  }

#if STYLE_RGB
  vec4 A = subsamples(fa);
  vec4 B = subsamples(fb);
  vec3 g = 0.25 * (rgb(base + SUB0, A.x, B.x) + rgb(base + SUB1, A.y, B.y) + rgb(base + SUB2, A.z, B.z) +
                   rgb(base + SUB3, A.w, B.w));
  // out = clamp(bg + 0.95 * (g0, g1, g2) * (0.3 + 0.7 * m15))
  fragColor = vec4(clamp(uBg + g * (0.3 + 0.7 * m15) * 0.95, 0.0, 1.0), 1.0);
#else
  float fF[9];
  for (int k = 0; k < 9; k++) fF[k] = fa[k] + fb[k];
  vec4 F = subsamples(fF);

#if STYLE_CLASSIC || STYLE_RADIAL || STYLE_FRINGES
#if STYLE_CLASSIC
  float P = 0.25 * (grating(base + SUB0, F.x, uCosA, uSinA, uTilt) + grating(base + SUB1, F.y, uCosA, uSinA, uTilt) +
                    grating(base + SUB2, F.z, uCosA, uSinA, uTilt) + grating(base + SUB3, F.w, uCosA, uSinA, uTilt));
#elif STYLE_RADIAL
  float P = 0.25 * (radial(base + SUB0, F.x) + radial(base + SUB1, F.y) + radial(base + SUB2, F.z) +
                    radial(base + SUB3, F.w));
#else
  float P = 0.25 * (fringes(base + SUB0, F.x) + fringes(base + SUB1, F.y) + fringes(base + SUB2, F.z) +
                    fringes(base + SUB3, F.w));
#endif
  // out = comp(bg, ink, P * dim), dim = bgDim + (1 - bgDim) * m15, ink = ramp3(eq, ink0..2, inkMid) or solid ink0
  float dim = uBgDim + (1.0 - uBgDim) * m15;
  vec3 ink = uInkSolid ? uInk0 : ramp3(eq, uInk0, uInk1, uInk2, uInkMid);
  fragColor = vec4(comp(uBg, ink, P * dim), 1.0);
#endif

#if STYLE_DOTS
  float P = 0.25 * (dots(base + SUB0, F.x) + dots(base + SUB1, F.y) + dots(base + SUB2, F.z) +
                    dots(base + SUB3, F.w));
  // out = comp(bg, ink0, clamp(1.3 P) * (0.3 + 0.7 * m15))
  fragColor = vec4(comp(uBg, uInk0, clamp(P * 1.3, 0.0, 1.0) * (0.3 + 0.7 * m15)), 1.0);
#endif

#if STYLE_WOVEN
  // h: classic at 0 deg with F; vv: classic at 90 deg (u = X, v = -Y) with 0.8 F
  float h = 0.25 * (grating(base + SUB0, F.x, 1.0, 0.0, uTilt) + grating(base + SUB1, F.y, 1.0, 0.0, uTilt) +
                    grating(base + SUB2, F.z, 1.0, 0.0, uTilt) + grating(base + SUB3, F.w, 1.0, 0.0, uTilt));
  vec4 F8 = F * 0.8;
  float vv = 0.25 * (grating(base + SUB0, F8.x, 0.0, 1.0, uTilt) + grating(base + SUB1, F8.y, 0.0, 1.0, uTilt) +
                     grating(base + SUB2, F8.z, 0.0, 1.0, uTilt) + grating(base + SUB3, F8.w, 0.0, 1.0, uTilt));
  // out = comp(comp(bg, ink1, 0.85 vv), ink0, 0.9 h) * (0.35 + 0.65 m15)
  vec3 c = comp(comp(uBg, uInk1, vv * 0.85), uInk0, h * 0.9);
  fragColor = vec4(c * (0.35 + 0.65 * m15), 1.0);
#endif
#endif
}
