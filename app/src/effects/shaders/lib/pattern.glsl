// Patterns (looks.md §2.4).

// contour(v, width): the lab's anti-aliased lines at integer v. f = |v - round(v)| (half to even, like np.round),
// w = |dv/dx| + |dv/dy| + 1e-4 from v at the four neighbouring texels (left, right, up, down), as np.gradient takes
// it (common.glsl slope(): central inside, one-sided at the border). Not dFdx, which works on 2 x 2 pixel blocks.
float contour(float v, float vl, float vr, float vu, float vd, float width, ivec2 ij) {
  float w = slope(v, vl, vr, vu, vd, ij);
  return clamp(1.0 - abs(v - roundEven(v)) / (w * width), 0.0, 1.0);
}

// The lab's bayer(8) matrix; bayer8 = (b + 0.5) / 64, indexed [Y mod 8][X mod 8].
const int BAYER8[64] = int[64](
  0, 32, 8, 40, 2, 34, 10, 42,
  48, 16, 56, 24, 50, 18, 58, 26,
  12, 44, 4, 36, 14, 46, 6, 38,
  60, 28, 52, 20, 62, 30, 54, 22,
  3, 35, 11, 43, 1, 33, 9, 41,
  51, 19, 59, 27, 49, 17, 57, 25,
  15, 47, 7, 39, 13, 45, 5, 37,
  63, 31, 55, 23, 61, 29, 53, 21);

float bayer8(int x, int y) {
  return (float(BAYER8[(y & 7) * 8 + (x & 7)]) + 0.5) / 64.0;
}
