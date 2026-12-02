// DINO patches (docs/spec/looks.md §3.5): the model's own view, one flat tile per DINO patch. Tile (i, j) =
// (floor(X * G / N), floor(Y * G / N)); its colour is the unguided r at the tile's centre pixel
// (floor((i + 0.5) * N / G), floor((j + 0.5) * N / G)), where the bicubic upscale passes through the patch value.
// Integer arithmetic throughout, so tile edges and centres are exact. onBg(recolour(r_tile), bg) with the pixel mask.
uniform highp sampler2D uD1; // r0, r1, r2, blur(eq * mask, 1)
uniform vec3 uHue;
uniform float uSaturation;
uniform vec3 uBg;

// The patch grid of the features tensor: 518 / 14 = 37 for DINOv2-small at the app's input size. The shader cannot
// see the tensor's shape, so a test (explore/tests/test_looks_features.py) holds this to the fixtures' grid.
const int G = 37;

void main() {
  ivec2 ij = pixelIJ();
  ivec2 tile = ij * G / N;
  ivec2 centre = (2 * tile + 1) * N / (2 * G); // floor((tile + 0.5) * N / G)
  vec3 r = texelFetch(uD1, centre, 0).rgb;
  fragColor = vec4(onBg(recolour(r, uHue, uSaturation), uBg, T2(ij).w), 1.0);
}
