// Foil (docs/spec/looks.md §3.3, lab `clay_foil`): thin-film hue from the surface angle and the depth rank.
uniform vec3 uLight;
uniform float uHueScale;
uniform float uSaturation;
uniform float uBump;
uniform vec3 uBg;

void main() {
  ivec2 ij = pixelIJ();
  vec4 t2 = T2(ij);
  vec3 n = bumped(t2.xyz, uBump);
  float a = n.x * 0.6 + n.y * 0.4 + (1.0 - n.z) * 1.8 + T0(ij).y * 0.5; // T0.y = eq
  float v = clamp(0.35 + 0.75 * shade(n, uLight), 0.0, 1.0);
  fragColor = vec4(onBg(hsv2rgb(fract(a * uHueScale), uSaturation, v), uBg, t2.w), 1.0);
}
