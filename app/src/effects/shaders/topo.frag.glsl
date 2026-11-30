// Topo (docs/spec/effects.md §4.4): one program per ink mode, INK_TWO_TONE / INK_RAMP (exactly one is 1).
// Contour field V = eq * n + 0.5 (the +0.5 keeps clipped flat regions between lines), one sample per pixel at the
// texel; line slope from the neighbouring texels (np.gradient). back = comp(bg, bgInk, scene, bgAlpha);
// out = finish(subject, back).
uniform float uN;
uniform float uWidth;
uniform float uMinorWidth; // two-tone
uniform int uMajorEvery;
uniform float uMinor; // ramp
uniform float uSteep;
uniform float uGain; // ramp
uniform vec3 uMajorInk; // two-tone
uniform vec3 uMinorInk; // two-tone
uniform vec3 uInk0; // ramp
uniform vec3 uInk1; // ramp
uniform vec3 uInk2; // ramp
uniform float uInkMid; // ramp
uniform vec3 uBg;
uniform vec3 uBgInk;
uniform float uBgAlpha;

float contourV(ivec2 p) {
  return T0(p).y * uN + 0.5;
}

void main() {
  ivec2 ij = pixelIJ();
  vec4 t0 = T0(ij);
  float V = t0.y * uN + 0.5;
  float w = slope(V, contourV(ij - ivec2(1, 0)), contourV(ij + ivec2(1, 0)), contourV(ij - ivec2(0, 1)),
                  contourV(ij + ivec2(0, 1)), ij);
#if INK_TWO_TONE
  // Lmaj = lines(V, width, majorEvery, 0, steep); Lmin = clamp(lines(V, minorWidth, 0, -, steep) - Lmaj)
  float Lmaj = lines(V, w, uWidth, uMajorEvery, 0.0, uSteep);
  float Lmin = clamp(lines(V, w, uMinorWidth, 0, 0.0, uSteep) - Lmaj, 0.0, 1.0);
  vec3 sub = comp(comp(uBg, uMinorInk, Lmin), uMajorInk, Lmaj);
#else
  // L = gain * lines(V, width, majorEvery, minor, steep); subject = comp(bg, ramp3(eq, ink0..2, inkMid), L)
  float L = uGain * lines(V, w, uWidth, uMajorEvery, uMinor, uSteep);
  vec3 sub = comp(uBg, ramp3(t0.y, uInk0, uInk1, uInk2, uInkMid), L);
#endif
  vec3 back = comp(uBg, uBgInk, sceneLines(ij), uBgAlpha);
  fragColor = vec4(finish(sub, back, t0.w), 1.0);
}
