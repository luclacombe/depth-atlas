// DINO blocks (docs/spec/looks.md §3.5, lab `dino_blocks`): components 4 to 6 on a 48 x 48 grid, shown in the blocks
// that hold the subject. The block of pixel (X, Y) is (floor(X * 48 / N), floor(Y * 48 / N)): what cv2's
// INTER_NEAREST does when it enlarges the grid (at N = 1024, floor(X * 3 / 64)).
uniform highp sampler2D uBlocks; // b3, b4, b5, block mask (48 x 48)
uniform vec3 uHue;
uniform float uSaturation;
uniform vec3 uBg;

void main() {
  vec4 b = texelFetch(uBlocks, pixelIJ() * 48 / N, 0);
  fragColor = vec4(b.a > 0.5 ? recolour(b.rgb, uHue, uSaturation) : uBg, 1.0);
}
