// Swap (docs/spec/looks.md §3.6, lab `fourier_swap`): ramp(swap^gamma), swap = uF0.a: the amplitude spectrum of
// the photo with the phase spectrum of the depth, already scaled to 0..1 by the field group.
uniform highp sampler2D uF0;
uniform vec4 uRamp[8];
uniform int uRampN;
uniform float uGamma;

void main() {
  float s = texelFetch(uF0, clampIJ(pixelIJ()), 0).a;
  fragColor = vec4(ramp(uRamp, uRampN, pow(s, uGamma)), 1.0);
}
