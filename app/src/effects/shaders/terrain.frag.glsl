// Terrain (docs/spec/looks.md §3.2, lab `terrain_hd`): the depth is cut into n steps, each a flat tint of the
// palette, lit by one light, with a contour line darkening every step edge. Over bg outside the subject.
uniform float uN;
uniform float uContour;
uniform vec4 uRamp[8];
uniform int uRampN;
uniform float uWidth;
uniform vec3 uLight;
uniform vec3 uBg;

float level(ivec2 p) {
  return T0(p).y * uN;
}

void main() {
  ivec2 ij = pixelIJ();
  float v = level(ij);
  vec4 t2 = T2(ij); // nx, ny, nz, mask
  vec3 tint = ramp(uRamp, uRampN, floor(v) / uN);
  vec3 c = tint * (0.4 + 0.8 * shade(t2.xyz, uLight));
  float line = contour(v, level(ij - ivec2(1, 0)), level(ij + ivec2(1, 0)), level(ij - ivec2(0, 1)),
                       level(ij + ivec2(0, 1)), uWidth, ij);
  c *= 1.0 - uContour * line;
  fragColor = vec4(onBg(c, uBg, t2.w), 1.0);
}
