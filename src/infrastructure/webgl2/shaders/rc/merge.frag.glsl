uniform sampler2D uNear;
uniform sampler2D uFar;
uniform ivec2 uGrid;
uniform ivec2 uFarGrid;
uniform int uRaySide;
uniform bool uHasFar;
uniform vec2 uFarOffset;
out vec4 oMerged;
void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  ivec2 probe = texel % uGrid;
  ivec2 tile = texel / uGrid;
  int parentSide = uRaySide / 2;
  int firstRay = 4 * (tile.x + tile.y * parentSide);
  vec2 farProbe = (vec2(probe) + 0.5) * 0.5 + uFarOffset;
  vec4 sum = vec4(0.0);
  for (int child = 0; child < 4; ++child) {
    int ray = firstRay + child;
    ivec2 rayTile = ivec2(ray % uRaySide, ray / uRaySide);
    vec4 value = decodeRay(texelFetch(uNear, rayTile * uGrid + probe, 0));
    if (uHasFar && value.a > 0.0) {
      vec4 farRay = sampleBlock(uFar, rayTile * uFarGrid, uFarGrid, farProbe);
      value = vec4(value.rgb + value.a * farRay.rgb, value.a * farRay.a);
    }
    sum += value;
  }
  vec4 mean = sum * 0.25;
  oMerged = vec4(encodeRadiance(mean.rgb), mean.a);
}
