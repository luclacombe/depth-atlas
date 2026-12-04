// Depth (docs/spec/effects.md §4.1): one program per style, STYLE_SCENE / STYLE_SUBJECT (exactly one is 1).
// scene: t = depth; subject: t = eq * mask (the raw soft mask, T2.w; 1 on the no-person fallback). One sample per
// pixel. Palette grey (t as grey), sunset (5-stop ramp) or custom (uLow, uMid, uHigh at 0, .5, 1); invert = 1 - t
// first.
uniform bool uSunset;
uniform bool uCustom;
uniform vec3 uLow;
uniform vec3 uMid;
uniform vec3 uHigh;
uniform bool uInvert;

// np.interp over the stops #140c28 @0, #6e1e5a @.35, #e65a3c @.6, #fab45a @.85, #fff0d2 @1
vec3 sunset(float t) {
  const vec3 c0 = vec3(20.0, 12.0, 40.0) / 255.0;
  const vec3 c1 = vec3(110.0, 30.0, 90.0) / 255.0;
  const vec3 c2 = vec3(230.0, 90.0, 60.0) / 255.0;
  const vec3 c3 = vec3(250.0, 180.0, 90.0) / 255.0;
  const vec3 c4 = vec3(255.0, 240.0, 210.0) / 255.0;
  if (t <= 0.0) return c0;
  if (t >= 1.0) return c4;
  if (t < 0.35) return c0 + (c1 - c0) / 0.35 * t;
  if (t < 0.6) return c1 + (c2 - c1) / 0.25 * (t - 0.35);
  if (t < 0.85) return c2 + (c3 - c2) / 0.25 * (t - 0.6);
  return c3 + (c4 - c3) / 0.15 * (t - 0.85);
}

void main() {
  ivec2 ij = pixelIJ();
#if STYLE_SCENE
  float t = T0(ij).x;
#else
  float t = T0(ij).y * T2(ij).w;
#endif
  if (uInvert) t = 1.0 - t;
  float c = clamp(t, 0.0, 1.0);
  vec3 custom = c < 0.5 ? mix(uLow, uMid, c * 2.0) : mix(uMid, uHigh, c * 2.0 - 1.0);
  fragColor = vec4(uCustom ? custom : uSunset ? sunset(t) : vec3(c), 1.0);
}
