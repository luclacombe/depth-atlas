// Scan (docs/spec/looks.md §3.3, lab `clay_scan`): structured light. Stripes from an off-axis projector bend
// with ds, the depth gradient, over a lit surface.
uniform vec3 uLight;
uniform float uLambda;
uniform float uK;
uniform vec3 uColour;
uniform float uRimLevel;
uniform float uBump;
uniform vec3 uBg;

void main() {
  ivec2 ij = pixelIJ();
  vec4 t2 = T2(ij);
  vec3 n = bumped(t2.xyz, uBump);
  // [sin(2 pi x) > 0] as halfOn(x): phases reach ~270 periods, where sin loses precision on some GPUs
  float x = float(ij.x) / uLambda + T3(ij).y * uK; // T3.y = ds
  float stripe = halfOn(x) ? 1.0 : 0.0;
  vec3 c = uColour * (0.25 + 0.75 * shade(n, uLight)) * stripe + rim(n, 3.0) * uRimLevel;
  fragColor = vec4(onBg(c, uBg, t2.w), 1.0);
}
