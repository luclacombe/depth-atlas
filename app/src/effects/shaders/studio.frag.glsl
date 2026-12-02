// Studio (docs/spec/looks.md §3.3, lab `clay_studio`): key * shade(Lkey) + fill * shade(Lfill)
// + rimColour * rimGain * rim(2.5), over bg.
uniform vec3 uLight; // the key light
uniform vec3 uKey;
uniform vec3 uFill;
uniform vec3 uRimColour;
uniform float uRimGain;
uniform float uBump;
uniform vec3 uBg;

// The fill comes from the opposite side of the key and is not a param (the lab's (0.7, 0.1, 0.7)).
const vec3 FILL_DIR = vec3(0.7, 0.1, 0.7);

void main() {
  vec4 t2 = T2(pixelIJ());
  vec3 n = bumped(t2.xyz, uBump);
  vec3 c = uKey * shade(n, uLight) + uFill * shade(n, normalize(FILL_DIR)) + uRimColour * uRimGain * rim(n, 2.5);
  fragColor = vec4(onBg(c, uBg, t2.w), 1.0);
}
