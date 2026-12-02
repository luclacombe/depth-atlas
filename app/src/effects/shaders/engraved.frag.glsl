// Engraved (docs/spec/looks.md §3.3, lab `clay_engraved`): a lit surface with contour lines of the depth rank
// cut into it.
uniform vec3 uLight;
uniform float uN;
uniform float uLineDepth;
uniform vec3 uTint;
uniform vec3 uLineInk;
uniform float uBump;
uniform vec3 uBg;

// eq * n at a texel, the value whose integer levels are the lines
float level(ivec2 p) {
  return T0(p).y * uN;
}

void main() {
  ivec2 ij = pixelIJ();
  vec4 t2 = T2(ij);
  vec3 n = bumped(t2.xyz, uBump);
  vec3 base = uTint * (0.2 + 0.8 * shade(n, uLight));
  float l = contour(level(ij), level(ij - ivec2(1, 0)), level(ij + ivec2(1, 0)), level(ij - ivec2(0, 1)),
                    level(ij + ivec2(0, 1)), 1.0, ij);
  vec3 c = base * (1.0 - uLineDepth * l) + uLineInk * l;
  fragColor = vec4(onBg(c, uBg, t2.w), 1.0);
}
