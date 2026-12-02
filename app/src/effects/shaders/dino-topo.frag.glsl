// DINO topo (docs/spec/looks.md §3.5, lab `dino_topo`): contour lines of the first DINO component, a map of what the
// model sees: l = contour(blur(g0, 2) * n, width), onBg(recolour(g) * (base + l), bg).
uniform highp sampler2D uD0; // g0, g1, g2, blur(g0, 2)
uniform float uN;
uniform float uWidth;
uniform float uBase;
uniform vec3 uHue;
uniform float uSaturation;
uniform vec3 uBg;

float level(ivec2 p) {
  return texelFetch(uD0, clampIJ(p), 0).a * uN;
}

void main() {
  ivec2 ij = pixelIJ();
  float l = contour(level(ij), level(ij - ivec2(1, 0)), level(ij + ivec2(1, 0)), level(ij - ivec2(0, 1)),
                    level(ij + ivec2(0, 1)), uWidth, ij);
  vec3 g = recolour(texelFetch(uD0, ij, 0).rgb, uHue, uSaturation);
  fragColor = vec4(onBg(g * (uBase + l), uBg, T2(ij).w), 1.0);
}
