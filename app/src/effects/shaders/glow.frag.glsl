// Glow (docs/spec/looks.md §3.3, lab `sunset_hd`): the depth rank through a palette, lit a little.
// No bump: the normals only modulate the colours.
uniform vec4 uRamp[8];
uniform int uRampN;
uniform vec3 uLight;
uniform float uLightGain;
uniform float uBase;
uniform vec3 uBg;

void main() {
  ivec2 ij = pixelIJ();
  vec4 t2 = T2(ij);
  vec3 c = ramp(uRamp, uRampN, T0(ij).y) * (uBase + uLightGain * shade(t2.xyz, uLight)); // T0.y = eq
  fragColor = vec4(onBg(c, uBg, t2.w), 1.0);
}
