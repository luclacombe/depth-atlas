// DINO texture (docs/spec/looks.md §3.5, lab `dino_texture`): onBg(recolour(r), bg), r = the same components as dino
// without the guided filter, so blockier and following the features, not the edges.
uniform highp sampler2D uD1; // r0, r1, r2, blur(eq * mask, 1)
uniform vec3 uHue;
uniform float uSaturation;
uniform vec3 uBg;

void main() {
  ivec2 ij = pixelIJ();
  vec3 r = texelFetch(uD1, ij, 0).rgb;
  fragColor = vec4(onBg(recolour(r, uHue, uSaturation), uBg, T2(ij).w), 1.0);
}
