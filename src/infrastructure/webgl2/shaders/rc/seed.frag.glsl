uniform sampler2D uGeometry;
out vec4 oSeed;
bool surface(ivec2 p) {
  return occupied(uGeometry, p) &&
         !(occupied(uGeometry, p + ivec2(-1, 0)) &&
           occupied(uGeometry, p + ivec2(1, 0)) &&
           occupied(uGeometry, p + ivec2(0, -1)) &&
           occupied(uGeometry, p + ivec2(0, 1)));
}
void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * JFA_SCALE;
  ivec2 seed = ivec2(-1);
  // Half resolution still searches all four source pixels for a surface.
  for (int y = 0; y < JFA_SCALE; ++y) {
    for (int x = 0; x < JFA_SCALE; ++x) {
      ivec2 p = base + ivec2(x, y);
      if (seed.x < 0 && surface(p)) seed = p;
    }
  }
  oSeed = packSeed(seed);
}
