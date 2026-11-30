#version 300 es
precision highp float;
// Draws the 1024 render into the canvas: trilinear (mipmapped) downscale. Texture row 0 is the bottom image row,
// which is where GL puts uv.y = 0, so no flip is needed.
uniform sampler2D uSrc;
in vec2 vUv;
out vec4 fragColor;
void main() {
  fragColor = vec4(texture(uSrc, vUv).rgb, 1.0);
}
