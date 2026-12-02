// Normals (docs/spec/looks.md §3.1, lab `normal_map`): onBg(n' * 0.5 + 0.5, bg), n' = n scaled by bump.
// The pattern for looks after v0: one program, uniforms named after the params (effects/program-kit.ts).
uniform float uBump;
uniform vec3 uBg;

void main() {
  ivec2 ij = pixelIJ();
  vec4 t2 = T2(ij); // nx, ny, nz, mask
  vec3 n = bumped(t2.xyz, uBump);
  fragColor = vec4(onBg(n * 0.5 + 0.5, uBg, t2.w), 1.0);
}
