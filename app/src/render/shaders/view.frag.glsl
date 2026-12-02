#version 300 es
precision highp float;
precision highp int;
// Field views (engine.md §4.4): one field through a fixed colour map, every value clamped to 0..1. Fields are y-down
// (texel row 0 = image row 0) and the view target is drawn bottom-up like the render target (common.glsl pixelIJ),
// so the blit to the canvas treats both alike.
uniform highp sampler2D uField;
uniform int uMap;     // 0: grey of channel uChannel; 1: RGB; 2: normals, ½n + ½
uniform int uChannel; // 0..3
out vec4 fragColor;
void main() {
  int n = textureSize(uField, 0).y;
  vec4 f = texelFetch(uField, ivec2(int(gl_FragCoord.x), n - 1 - int(gl_FragCoord.y)), 0);
  vec3 c = uMap == 0 ? vec3(f[uChannel]) : uMap == 1 ? f.rgb : 0.5 * f.rgb + 0.5;
  fragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
