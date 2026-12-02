// DINO clay (docs/spec/looks.md §3.5, lab `clay_dino`): the DINO colours lit as clay,
// onBg(recolour(g) * (0.2 + 0.95 * shade), bg).
uniform highp sampler2D uD0; // g0, g1, g2, blur(g0, 2)
uniform vec3 uLight;
uniform vec3 uHue;
uniform float uSaturation;
uniform float uBump;
uniform vec3 uBg;

void main() {
  ivec2 ij = pixelIJ();
  vec4 t2 = T2(ij); // nx, ny, nz, mask
  vec3 n = bumped(t2.xyz, uBump);
  vec3 g = recolour(texelFetch(uD0, ij, 0).rgb, uHue, uSaturation);
  fragColor = vec4(onBg(g * (0.2 + 0.95 * shade(n, uLight)), uBg, t2.w), 1.0);
}
