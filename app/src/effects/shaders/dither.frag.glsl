// Bayer dither (docs/spec/looks.md §3.4, lab `bayer_hd` and `clay_dither`). tone() is what to print at a texel,
// from depth and the photo's brightness or from a lit surface, zero outside the subject. The picture is averaged
// over the cell x cell block holding the pixel (cv2 INTER_AREA at an integer factor), then quantised to `levels`
// with the 8 x 8 Bayer matrix indexed by block, so every pixel of a block gets the same colour.
uniform vec4 uRamp[8];
uniform int uRampN;
uniform float uLevels;
uniform int uCell; // option index: cell = 1, 2 or 4
uniform int uSource; // option index: 0 depth, 1 light
uniform float uLumMix;
uniform float uAmbient;
uniform vec3 uLight;

float tone(ivec2 p) {
  float mask = T2(p).w;
  if (uSource == 0) return ((1.0 - uLumMix) * T0(p).y + uLumMix * T3(p).x) * mask;
  return (uAmbient + (1.0 - uAmbient) * shade(T2(p).xyz, uLight)) * mask;
}

void main() {
  ivec2 ij = pixelIJ();
  int cell = 1 << uCell;
  ivec2 block = ij / cell;
  // the sum runs over rows, then columns, as the Python twin's does, so both round alike
  float sum = 0.0;
  for (int y = 0; y < cell; y++)
    for (int x = 0; x < cell; x++) sum += tone(block * cell + ivec2(x, y));
  float steps = uLevels - 1.0;
  float q = floor(sum / float(cell * cell) * steps + bayer8(block.x, block.y)) / steps;
  fragColor = vec4(ramp(uRamp, uRampN, q), 1.0);
}
