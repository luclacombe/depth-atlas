// Chrome (docs/spec/looks.md §3.3, lab `clay_chrome`): the view ray mirrored off the normal into a procedural sky.
uniform int uSky; // 0 sunset, 1 ice: picks the ramps below
uniform float uGlare;
uniform vec3 uHorizon;
uniform float uBump;
uniform vec3 uBg;
// The ramps of both skies, 8 stop slots each, sky k at [8k, 8k + 8) (families/shading.gl.ts). Every sky has the
// same number of stops, so only the stops are passed, not their count.
uniform vec4 uSkyStops[16];
uniform vec4 uGroundStops[16];

const int SKY_STOPS = 4;
const int GROUND_STOPS = 3;
// The lab's highlight direction (-0.5, -0.7, 0.5), fixed.
const vec3 GLARE_DIR = vec3(-0.5, -0.7, 0.5);

void main() {
  vec4 t2 = T2(pixelIJ());
  vec3 n = bumped(t2.xyz, uBump);
  vec3 r = 2.0 * n.z * n - vec3(0.0, 0.0, 1.0);
  float t = -r.y; // up in the picture is -y

  vec4 sky[8];
  vec4 ground[8];
  for (int k = 0; k < 8; k++) {
    sky[k] = uSkyStops[uSky * 8 + k];
    ground[k] = uGroundStops[uSky * 8 + k];
  }
  vec3 env = t > 0.0 ? ramp(sky, SKY_STOPS, t) : ramp(ground, GROUND_STOPS, -t);
  env += exp(-abs(t) * 60.0) * uHorizon;
  env += uGlare * pow(clamp(dot(r, normalize(GLARE_DIR)), 0.0, 1.0), 80.0);
  fragColor = vec4(onBg(env, uBg, t2.w), 1.0);
}
