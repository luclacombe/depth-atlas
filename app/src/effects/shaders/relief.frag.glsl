// Relief (docs/spec/looks.md §3.1, lab `raw_relief`): onBg(ramp(R), bg), R = the relief field (uRelief, R32F:
// equalised depth plus its fine detail, CLAHE'd), 1 - R when inverted.
uniform highp sampler2D uRelief;
uniform vec4 uRamp[8];
uniform int uRampN;
uniform bool uInvert;
uniform vec3 uBg;

void main() {
  ivec2 ij = pixelIJ();
  float r = texelFetch(uRelief, clampIJ(ij), 0).r;
  if (uInvert) r = 1.0 - r;
  fragColor = vec4(onBg(ramp(uRamp, uRampN, r), uBg, T2(ij).w), 1.0);
}
