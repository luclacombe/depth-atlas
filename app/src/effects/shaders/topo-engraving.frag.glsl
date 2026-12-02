// Topo engraving (docs/spec/looks.md §3.7, lab topo_variants.engraving): v0 topo's contour lines, as thick as the
// photo is dark, so the features come back through them. One sample per pixel at the texel, like topo.frag.glsl.
//   V = eq * n + 0.5, width = widthMin + widthGain * (invertTone ? tone : 1 - tone), L = lines(V, width, 0, -, 1),
//   out = finish(comp(bg, ink, L), comp(bg, bgInk, scene, bgAlpha)).
uniform highp sampler2D uTone; // tone, blur(tone, 1)
uniform float uN;
uniform float uWidthGain;
uniform float uWidthMin;
uniform bool uInvertTone;
uniform vec3 uInk;
uniform vec3 uBg;
uniform vec3 uBgInk;
uniform float uBgAlpha;

float contourV(ivec2 p) {
  return T0(p).y * uN + 0.5;
}

void main() {
  ivec2 ij = pixelIJ();
  vec4 t0 = T0(ij);
  float V = contourV(ij);
  float w = slope(V, contourV(ij - ivec2(1, 0)), contourV(ij + ivec2(1, 0)), contourV(ij - ivec2(0, 1)),
                  contourV(ij + ivec2(0, 1)), ij);
  float tone = texelFetch(uTone, clampIJ(ij), 0).r;
  float width = uWidthMin + uWidthGain * (uInvertTone ? tone : 1.0 - tone);
  vec3 sub = comp(uBg, uInk, lines(V, w, width, 0, 0.0, 1.0));
  vec3 back = comp(uBg, uBgInk, sceneLines(ij), uBgAlpha);
  fragColor = vec4(finish(sub, back, t0.w), 1.0);
}
