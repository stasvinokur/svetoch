uniform sampler2D uSeeds;
uniform int uJump;
out vec4 oSeed;
void main() {
  ivec2 cell = ivec2(gl_FragCoord.xy);
  ivec2 size = textureSize(uSeeds, 0);
  vec2 position = gl_FragCoord.xy * float(JFA_SCALE);
  float best = 1e20;
  ivec2 seed = ivec2(-1);
  for (int y = -1; y <= 1; ++y) {
    for (int x = -1; x <= 1; ++x) {
      ivec2 neighbor = cell + ivec2(x, y) * uJump;
      if (any(lessThan(neighbor, ivec2(0))) || any(greaterThanEqual(neighbor, size))) continue;
      ivec2 candidate = unpackSeed(texelFetch(uSeeds, neighbor, 0));
      if (candidate.x < 0) continue;
      vec2 offset = vec2(candidate) + 0.5 - position;
      float squared = dot(offset, offset);
      if (squared < best) {
        best = squared;
        seed = candidate;
      }
    }
  }
  oSeed = packSeed(seed);
}
