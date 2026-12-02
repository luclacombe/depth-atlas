// Clay (docs/spec/looks.md §3.3, lab `clay_hd`): onBg(tint * (ambient + (1 - ambient) * shade), bg).
uniform vec3 uLight;
uniform vec3 uTint;
uniform float uAmbient;
uniform float uBump;
uniform vec3 uBg;

void main() {
  vec4 t2 = T2(pixelIJ()); // nx, ny, nz, mask
  vec3 n = bumped(t2.xyz, uBump);
  vec3 c = uTint * (uAmbient + (1.0 - uAmbient) * shade(n, uLight));
  fragColor = vec4(onBg(c, uBg, t2.w), 1.0);
}
