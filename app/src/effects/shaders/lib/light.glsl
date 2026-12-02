// Light (looks.md §2.2). L comes from the `az` / `el` params as the uniform uLight (program-kit.ts lightVector),
// in the normal's frame: x right, y down, z toward the viewer.

// shade(L) = clamp(dot(n, L), 0, 1) (lab `shade`). An overload: common.glsl's shade(n) is v0's fixed light.
float shade(vec3 n, vec3 L) {
  return clamp(dot(n, L), 0.0, 1.0);
}

// rim(p) = clamp(1 - nz, 0, 1)^p (lab `rim`)
float rim(vec3 n, float p) {
  return pow(clamp(1.0 - n.z, 0.0, 1.0), p);
}

// The `bump` param: nx, ny scaled before renormalising, i.e. the normals derive would give with k = 500 * bump
// (exact, because n is proportional to (-k gx, -k gy, 1)).
vec3 bumped(vec3 n, float bump) {
  return normalize(vec3(n.xy * bump, n.z));
}
