// Colour helpers (looks.md §2.3, §2.4).

// A palette (palettes.ts) as np.interp: stops[k] = (rgb, position), n stops (the uniforms uRamp, uRampN), t clamped
// to 0..1. At a stop position it returns exactly that stop's colour, as numpy does.
vec3 ramp(vec4 stops[8], int n, float t) {
  t = clamp(t, 0.0, 1.0);
  for (int k = 1; k < n; k++) {
    if (t < stops[k].w) {
      vec4 a = stops[k - 1];
      vec4 b = stops[k];
      return a.rgb + (b.rgb - a.rgb) * ((t - a.w) / (b.w - a.w));
    }
  }
  return stops[n - 1].rgb;
}

// onBg(rgb, bg) = rgb * mask + bg * (1 - mask) (lab `on_bg`); with bg = #000000 it is the lab's rgb * mask.
vec3 onBg(vec3 rgb, vec3 bg, float mask) {
  return rgb * mask + bg * (1.0 - mask);
}

// matplotlib's hsv_to_rgb, h in [0, 1).
vec3 hsv2rgb(float h, float s, float v) {
  if (s == 0.0) return vec3(v);
  float h6 = h * 6.0;
  float i = floor(h6);
  float f = h6 - i;
  float p = v * (1.0 - s);
  float q = v * (1.0 - s * f);
  float t = v * (1.0 - s * (1.0 - f));
  int k = int(i) % 6;
  if (k == 0) return vec3(v, t, p);
  if (k == 1) return vec3(q, v, p);
  if (k == 2) return vec3(p, v, t);
  if (k == 3) return vec3(p, q, v);
  if (k == 4) return vec3(t, p, v);
  return vec3(v, p, q);
}

// recolour(c, hue, sat): rotate c around the grey axis, then move it away from its grey by sat. A rotation about
// (1, 1, 1) / sqrt(3) is a circulant matrix, so its first row `rot` (the uniform uHue, program-kit.ts hueRotation)
// describes all of it; hue 0 gives exactly (1, 0, 0), the identity. grey * (1 - sat) + c * sat is exact at sat 1.
vec3 recolour(vec3 c, vec3 rot, float sat) {
  vec3 r = vec3(dot(rot, c), dot(rot.zxy, c), dot(rot.yzx, c));
  float grey = (r.r + r.g + r.b) / 3.0;
  return clamp(grey * (1.0 - sat) + r * sat, 0.0, 1.0);
}
