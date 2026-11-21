uniform sampler2D uNear;
uniform sampler2D uFar;
uniform ivec2 uGrid;
uniform ivec2 uFarGrid;
uniform int uRaySide;
uniform bool uHasFar;
uniform vec2 uFarOffset;
layout(location = 0) out vec4 oMerged;
#ifdef KEEP_DIRECTIONS
layout(location = 1) out vec4 oDirections0;
layout(location = 2) out vec4 oDirections1;
layout(location = 3) out vec4 oDirections2;
#endif
void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  ivec2 probe = texel % uGrid;
  ivec2 tile = texel / uGrid;
  int parentSide = uRaySide / 2;
  int firstRay = 4 * (tile.x + tile.y * parentSide);
  vec2 farProbe = (vec2(probe) + 0.5) * 0.5 + uFarOffset;
  vec4 sum = vec4(0.0);
#ifdef KEEP_DIRECTIONS
  vec3 directions[4];
#endif
  for (int child = 0; child < 4; ++child) {
    int ray = firstRay + child;
    ivec2 rayTile = ivec2(ray % uRaySide, ray / uRaySide);
    vec4 value = decodeRay(texelFetch(uNear, rayTile * uGrid + probe, 0));
    if (uHasFar && value.a > 0.0) {
      vec4 farRay = sampleBlock(uFar, rayTile * uFarGrid, uFarGrid, farProbe);
      value = vec4(value.rgb + value.a * farRay.rgb, value.a * farRay.a);
    }
    sum += value;
#ifdef KEEP_DIRECTIONS
    directions[child] = encodeRadiance(value.rgb);
#endif
  }
  vec4 mean = sum * 0.25;
  oMerged = vec4(encodeRadiance(mean.rgb), mean.a);
#ifdef KEEP_DIRECTIONS
  oDirections0 = vec4(directions[0], directions[1].r);
  oDirections1 = vec4(directions[1].gb, directions[2].rg);
  oDirections2 = vec4(directions[2].b, directions[3]);
#endif
}
