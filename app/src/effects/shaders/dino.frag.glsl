// DINO (docs/spec/looks.md §3.5, lab `dino_hd`): onBg(recolour(g), bg), g = the guided PCA colours of DINOv2's features.
uniform highp sampler2D uD0; // g0, g1, g2, blur(g0, 2)
uniform vec3 uHue;
uniform float uSaturation;
uniform vec3 uBg;

void main() {
  ivec2 ij = pixelIJ();
  vec3 g = texelFetch(uD0, ij, 0).rgb;
  fragColor = vec4(onBg(recolour(g, uHue, uSaturation), uBg, T2(ij).w), 1.0);
}
