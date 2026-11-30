// Bands (docs/spec/effects.md §4.3). Band field V = eq * n + 0.5, composed per texel and interpolated to the
// 2 x 2 sub-samples; band index floor(V) mod k picks a colour per sub-sample and the colours are averaged. Form
// shading once per pixel: subject = avg(c_i) * ((1 - form) + form * shade(normal)). Background:
// comp(bg, bgInk, scene, bgAlpha); out = finish(subject, background).
uniform float uN;
uniform int uK; // 2, 3 or 4 colours
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform vec3 uC4;
uniform float uForm;
uniform vec3 uBg;
uniform vec3 uBgInk;
uniform float uBgAlpha;

vec3 band(float V) {
  int i = max(int(floor(V)), 0) % uK; // V >= 0.5 (eq in [0, 1]); max() keeps % away from negatives
  return i == 0 ? uC1 : (i == 1 ? uC2 : (i == 2 ? uC3 : uC4));
}

void main() {
  ivec2 ij = pixelIJ();
  float v[9];
  for (int k = 0; k < 9; k++) v[k] = T0(nbr(ij, k)).y * uN + 0.5;
  vec4 V = subsamples(v);
  vec3 sub = (band(V.x) + band(V.y) + band(V.z) + band(V.w)) * 0.25;
  sub *= (1.0 - uForm) + uForm * shade(T2(ij).xyz);
  vec3 back = comp(uBg, uBgInk, sceneLines(ij), uBgAlpha);
  fragColor = vec4(finish(sub, back, T0(ij).w), 1.0);
}
