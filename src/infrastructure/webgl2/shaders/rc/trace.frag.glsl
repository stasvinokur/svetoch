uniform sampler2D uGeometry;
uniform sampler2D uAlbedo;
uniform sampler2D uEmission;
uniform sampler2D uDistance;
uniform sampler2D uPrevious;
uniform ivec2 uGrid;
uniform int uRaySide;
uniform float uSpacing;
uniform float uBaseSpacing;
uniform vec2 uInterval;
uniform bool uBounce;
uniform vec2 uProbePhase;
uniform vec2 uHistoryOffset;
uniform vec2 uHistoryPhase;
out vec4 oRay;
const vec3 ENV = vec3(0.010, 0.014, 0.022);

vec4 sampleHit(vec2 p, ivec2 texel, vec2 direction) {
  vec4 material = texelFetch(uAlbedo, texel, 0);
  vec3 value = decodeRay(texelFetch(uEmission, texel, 0)).rgb;
  if (uBounce && material.a > 0.0) {
    // Sample on the incident side of the surface, where probes see incoming light.
    vec2 surface = p - direction * (uBaseSpacing + 0.75) + uHistoryOffset;
    if (all(greaterThanEqual(surface, vec2(0.0))) && all(lessThan(surface, ZONE))) {
      vec3 incident = sampleBlock(uPrevious, ivec2(0), textureSize(uPrevious, 0),
                                 (surface - uHistoryPhase) / uBaseSpacing).rgb;
      value += material.rgb * min(0.7, material.a) * incident;
    }
  }
  return vec4(value, 0.0);
}

vec4 traceRay(vec2 origin, vec2 direction) {
  float t = uInterval.x;
  // c0–c1 have 2×2 and 4×4 ray tiles. Keep their near-field sampling at 1 px.
  float minStep = uRaySide <= 4 ? 1.0 : clamp(0.5 * uSpacing, 1.0, 3.0);
  // At least one pixel per step. 912 steps cover the zone diagonal.
  for (int step = 0; step < 912; ++step) {
    if (t >= uInterval.y) break;
    vec2 p = origin + t * direction;
    if (any(lessThan(p, vec2(0.0))) || any(greaterThanEqual(p, ZONE))) return vec4(ENV, 0.0);
    ivec2 texel = ivec2(p);
    if (texelFetch(uGeometry, texel, 0).a > 0.5) {
      return sampleHit(p, texel, direction);
    }
    float distanceToSeed = unpackDistance(texelFetch(uDistance, texel / JFA_SCALE, 0));
    // Allow for the field sample footprint and the finite size of a seed pixel.
    float margin = 0.71 * float(JFA_SCALE) + 0.85;
#if JFA_SCALE == 2
    margin += 1.42; // Half-resolution cells can share one representative seed.
#endif
    float safeStep = max(1.0, distanceToSeed - margin);
    float advance = min(max(minStep, safeStep), uInterval.y - t);
    if (advance > safeStep) {
      // Check geometry in the forced step without another distance-field lookup.
      vec2 midpoint = origin + (t + 0.5 * advance) * direction;
      ivec2 middleTexel = ivec2(floor(midpoint));
      if (occupied(uGeometry, middleTexel)) return sampleHit(midpoint, middleTexel, direction);
    }
    t += advance;
  }
  return vec4(0.0, 0.0, 0.0, 1.0);
}

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  ivec2 tile = texel / uGrid;
  int ray = tile.x + tile.y * uRaySide;
  float angle = 6.28318530718 * (float(ray) + 0.5) / float(uRaySide * uRaySide);
  vec2 direction = vec2(cos(angle), sin(angle));
  // A padded edge probe can land exactly on the zone boundary.
  vec2 origin = clamp((vec2(texel % uGrid) + 0.5) * uSpacing + uProbePhase, vec2(0.0), ZONE - 0.5);
  vec4 result = traceRay(origin, direction);
  oRay = vec4(encodeRadiance(result.rgb), result.a);
}
