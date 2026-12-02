// Ink (docs/spec/looks.md §3.4, M4 `new_ink`): TEED edges printed as ink on paper, heavier where the subject is
// closer (depth) and lighter outside it (outside).
uniform highp sampler2D uEdges;
uniform float uWeight;
uniform float uDepth;
uniform vec3 uInk;
uniform vec3 uPaper;
uniform float uOutside;

void main() {
  ivec2 ij = pixelIJ();
  float edge = texelFetch(uEdges, clampIJ(ij), 0).r;
  float e = clamp(edge * uWeight, 0.0, 1.0) * ((1.0 - uDepth) + uDepth * T0(ij).y) *
            clamp(T2(ij).w + uOutside, 0.0, 1.0);
  fragColor = vec4(mix(uInk, uPaper, 1.0 - e), 1.0);
}
