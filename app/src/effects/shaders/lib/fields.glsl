// Shared GLSL for looks after v0 (docs/spec/looks.md §2): every file in lib/ is prepended, after common.glsl, to
// every look built with lookProgram (effects/program-kit.ts). Functions take what they need as arguments, so each
// look declares its own uniforms (programs.test.ts checks that the declared and the set ones match).
//
// Fields (looks.md §2.1): T0 to T2 as v0 (common.glsl), plus T3. Notation of looks.md: eq = T0.y, mask = T2.w,
// n = T2.xyz, lumN = T3.x, ds = T3.y; X, Y = pixelIJ(), the integer pixel index at 1024, y down.
uniform highp sampler2D uT3; // lumN, ds (RG32F: b = 0, a = 1)

vec4 T3(ivec2 p) {
  return texelFetch(uT3, clampIJ(p), 0);
}
