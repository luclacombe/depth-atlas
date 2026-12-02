// Moiré engraved (docs/spec/looks.md §3.7, lab moire4.engraved): two horizontal gratings whose lines are as thick
// as the photo is dark, so the features come back through the moiré. Written by hand, not as a bare lookProgram
// shader, for v0's supersampling: F (the phase of moire.frag.glsl) and the line duty D are composed per texel and
// interpolated at the 2 x 2 sub-samples, coverage P averaged, ink and dim once per pixel.
uniform highp sampler2D uTone; // tone, blur(tone, 1)
uniform float uLambda;
uniform float uLineGain;
uniform float uLineMin;
uniform float uKs;
uniform float uKd;
uniform float uKb;
uniform float uTilt;
uniform float uBgDim;
uniform vec3 uInk;
uniform vec3 uBg;

// (F, D) at a texel, D = clamp(lineMin + lineGain (1 - toneSoft)). Both are interpolated, and the clamp is not
// linear, so D is composed here and not at the sub-sample.
vec2 phaseAndDuty(ivec2 p) {
  vec4 a = T0(p); // depth, eq, m15, m08
  float F = a.x * uKb + a.z * (a.y * uKs + T1(p).x * uKd);
  float soft = texelFetch(uTone, clampIJ(p), 0).g;
  return vec2(F, clamp(uLineMin + uLineGain * (1.0 - soft), 0.0, 1.0));
}

// P = [fract(Y / lambda) < D] AND [fract(Y / lambda + X / lambda * tilt + F) < D]. The first test is made on the
// remainder of Y / lambda, so that sub-rows exactly on a period (Y = 5k at lambda 5) are decided as in exact
// arithmetic where the GPU's division is not correctly rounded (halfOnPeriod, common.glsl, does the same).
float engraved(vec2 XY, float F, float D) {
  float r = XY.y - uLambda * floor(XY.y / uLambda);
  if (r < 0.0) r += uLambda;
  else if (r >= uLambda) r -= uLambda;
  bool g1 = r < D * uLambda;
  bool g2 = fract(XY.y / uLambda + XY.x / uLambda * uTilt + F) < D;
  return (g1 && g2) ? 1.0 : 0.0;
}

void main() {
  ivec2 ij = pixelIJ();
  vec2 base = vec2(ij);
  float m15 = T0(ij).z;

  float fF[9];
  float fD[9];
  for (int k = 0; k < 9; k++) {
    vec2 fd = phaseAndDuty(nbr(ij, k));
    fF[k] = fd.x;
    fD[k] = fd.y;
  }
  vec4 F = subsamples(fF);
  vec4 D = subsamples(fD);
  float P = 0.25 * (engraved(base + SUB0, F.x, D.x) + engraved(base + SUB1, F.y, D.y) +
                    engraved(base + SUB2, F.z, D.z) + engraved(base + SUB3, F.w, D.w));
  // out = comp(bg, ink, P * dim), dim = bgDim + (1 - bgDim) * m15
  float dim = uBgDim + (1.0 - uBgDim) * m15;
  fragColor = vec4(comp(uBg, uInk, P * dim), 1.0);
}
