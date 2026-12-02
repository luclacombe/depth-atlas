// Ink topo (docs/spec/looks.md §3.4, M4 `new_ink_topo`): TEED edges over depth contour lines, both through one
// palette. The contours stay inside the subject; the edges run everywhere.
uniform highp sampler2D uEdges;
uniform float uN;
uniform float uWeight;
uniform vec4 uRamp[8];
uniform int uRampN;
uniform float uContour;
uniform float uWidth;

float level(ivec2 p) {
  return T0(p).y * uN;
}

void main() {
  ivec2 ij = pixelIJ();
  float line = contour(level(ij), level(ij - ivec2(1, 0)), level(ij + ivec2(1, 0)), level(ij - ivec2(0, 1)),
                       level(ij + ivec2(0, 1)), uWidth, ij);
  float c = line * uContour * T2(ij).w;
  float e = clamp(texelFetch(uEdges, clampIJ(ij), 0).r * uWeight, 0.0, 1.0);
  fragColor = vec4(ramp(uRamp, uRampN, max(c, e)), 1.0);
}
