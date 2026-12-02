// Band-pass (docs/spec/looks.md §3.6, lab `fourier_bandpass`): clamp(r) * ramp(0.2 + 0.8 eq) * gain, r = the band
// of the photo's frequencies (uF1.rgb: low, mid, high) `band` picks. Not clamped after the gain, as the lab.
uniform highp sampler2D uF1;
uniform vec4 uRamp[8];
uniform int uRampN;
uniform int uBand; // low, mid, high
uniform float uGain;

void main() {
  ivec2 ij = pixelIJ();
  vec3 bands = texelFetch(uF1, clampIJ(ij), 0).rgb;
  float r = uBand == 0 ? bands.r : (uBand == 1 ? bands.g : bands.b);
  float eq = T0(ij).y;
  fragColor = vec4(clamp(r, 0.0, 1.0) * ramp(uRamp, uRampN, 0.2 + 0.8 * eq) * uGain, 1.0);
}
