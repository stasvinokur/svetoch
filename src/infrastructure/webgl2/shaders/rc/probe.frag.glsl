uniform sampler2D uMean;
uniform sampler2D uDirections0;
uniform sampler2D uDirections1;
uniform sampler2D uDirections2;
uniform sampler2D uGeometry;
uniform vec2 uPlayer;
uniform vec2 uOrigin;
uniform vec2 uPhase;
uniform float uSpacing;
uniform vec3 uPoints[MAX_POINTS];
out vec4 oSample;

const vec2 QUADRANTS[4] = vec2[4](vec2(1, 1), vec2(-1, 1), vec2(-1, -1), vec2(1, -1));

bool occluding(vec2 p) {
  vec4 geometry = texelFetch(uGeometry, ivec2(p), 0);
  return geometry.a > 0.5 && geometry.b < 0.49;
}

vec4 incoming(vec2 center, vec2 position, int quadrant) {
  ivec2 grid = textureSize(uMean, 0);
  if (any(lessThan(position, vec2(0.0))) || any(greaterThanEqual(position, ZONE))) return vec4(0.0);
  ivec2 cell = clamp(ivec2(floor((position - uPhase) / uSpacing)), ivec2(0), grid - 1);
  vec2 probe = clamp((vec2(cell) + 0.5) * uSpacing + uPhase, vec2(0.0), ZONE - 0.5);
  if (occluding(probe)) return vec4(0.0);
  // A shifted probe must remain on the crystal's side of a nearby wall.
  float span = length(probe - center);
  for (float stepAt = 2.0; stepAt < span; stepAt += 4.0) {
    if (occluding(mix(center, probe, stepAt / span))) return vec4(0.0);
  }
  vec4 a = texelFetch(uDirections0, cell, 0);
  vec4 b = texelFetch(uDirections1, cell, 0);
  vec4 c = texelFetch(uDirections2, cell, 0);
  vec3 packedLight = quadrant == 0 ? a.rgb : quadrant == 1 ? vec3(a.a, b.rg) : quadrant == 2 ? vec3(b.ba, c.r) : c.gba;
  return vec4(decodeRay(vec4(packedLight, 0.0)).rgb, 1.0);
}

vec3 incident(vec3 point) {
  vec2 center = point.xy - uOrigin;
  ivec2 grid = textureSize(uMean, 0);
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 4; ++i) {
    // Read the outward quadrant from just beyond the emitting disk.
    // Approach from both axes so an adjacent light can still reach the crystal.
    vec2 offset = QUADRANTS[i] * (point.z + uSpacing + 1.0);
    vec4 x = incoming(center, center + vec2(offset.x, 0.0), i);
    vec4 y = incoming(center, center + vec2(0.0, offset.y), i);
    sum += dot(x.rgb, vec3(1.0)) + x.a * 0.0001 >= dot(y.rgb, vec3(1.0)) + y.a * 0.0001 ? x : y;
  }
  vec3 outsideLight = sum.rgb / max(1.0, sum.a);
  if (texelFetch(uGeometry, ivec2(center), 0).a > 0.5) return outsideLight;
  return max(outsideLight, sampleBlock(uMean, ivec2(0), grid, (center - uPhase) / uSpacing).rgb);
}

void main() {
  int slot = int(gl_FragCoord.x);
  if (slot < 16) {
    ivec2 offset = ivec2(slot % 4, slot / 4);
    oSample = texelFetch(uMean, ivec2(uPlayer) + offset, 0);
  } else {
    oSample = vec4(encodeRadiance(incident(uPoints[slot - 16])), 1.0);
  }
}
