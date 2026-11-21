uniform sampler2D uSeeds;
uniform sampler2D uGeometry;
out vec4 oDistance;
void main() {
  vec2 position = gl_FragCoord.xy * float(JFA_SCALE);
  ivec2 seed = unpackSeed(texelFetch(uSeeds, ivec2(gl_FragCoord.xy), 0));
  // A missing seed is beyond the reach of 64 + 32 + ... + 1 JFA cells.
  float d = seed.x < 0 ? 120.0 * float(JFA_SCALE) : length(position - vec2(seed) - 0.5);
  if (occupied(uGeometry, ivec2(position))) d = -d;
  oDistance = packDistance(d);
}
