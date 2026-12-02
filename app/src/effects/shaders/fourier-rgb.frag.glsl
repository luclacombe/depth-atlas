// Phase (docs/spec/looks.md §3.6, lab `fourier_rgb`): the phase-only images of the photo, the depth and the
// normals' x (uF0.rgb) as one colour image, each raised to gamma, the channels in the order `order` names.
uniform highp sampler2D uF0;
uniform float uGamma;
uniform int uOrder; // rgb, gbr, brg

void main() {
  vec3 c = pow(texelFetch(uF0, clampIJ(pixelIJ()), 0).rgb, vec3(uGamma));
  if (uOrder == 1) c = c.gbr;
  else if (uOrder == 2) c = c.brg;
  fragColor = vec4(c, 1.0);
}
