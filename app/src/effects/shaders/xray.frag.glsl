// X-ray (docs/spec/looks.md §3.3, lab `clay_xray`): the rim glows, the light only fills a little.
uniform vec3 uLight;
uniform vec3 uColour;
uniform float uPower;
uniform float uFill;
uniform float uGain;
uniform float uBump;
uniform vec3 uBg;

void main() {
  vec4 t2 = T2(pixelIJ());
  vec3 n = bumped(t2.xyz, uBump);
  float e = 0.9 * rim(n, uPower) + uFill * shade(n, uLight);
  fragColor = vec4(onBg(uColour * uGain * e, uBg, t2.w), 1.0);
}
