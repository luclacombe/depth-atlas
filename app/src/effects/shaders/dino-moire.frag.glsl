// DINO moire (docs/spec/looks.md §3.5, lab `dino_moire`): horizontal stripes of period lambda, bent by the blurred
// depth d = blur(eq * mask, 1): s = 0.5 + 0.5 sin(2 pi (Y / lambda + d K)), onBg(recolour(g) * (0.25 + 0.85 s), bg).
// The phase reaches about 2000 rad, which GPUs reduce poorly, so the sine takes fract(phase): the same value.
uniform highp sampler2D uD0; // g0, g1, g2, blur(g0, 2)
uniform highp sampler2D uD1; // r0, r1, r2, blur(eq * mask, 1)
uniform float uLambda;
uniform float uK;
uniform vec3 uHue;
uniform float uSaturation;
uniform vec3 uBg;

void main() {
  ivec2 ij = pixelIJ();
  float d = texelFetch(uD1, ij, 0).a;
  float t = float(ij.y) / uLambda + d * uK;
  float s = 0.5 + 0.5 * sin(6.283185307179586 * fract(t));
  vec3 g = recolour(texelFetch(uD0, ij, 0).rgb, uHue, uSaturation);
  fragColor = vec4(onBg(g * (0.25 + 0.85 * s), uBg, T2(ij).w), 1.0);
}
