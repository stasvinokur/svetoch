uniform sampler2D uGeometry;
uniform sampler2D uDistance;
uniform int uRaySide;
uniform float uSpacing;
uniform vec2 uInterval;
uniform vec2 uProbePhase;

vec2 rayDirection(int ray) {
  float angle = 6.28318530718 * (float(ray) + 0.5) / float(uRaySide * uRaySide);
  return vec2(cos(angle), sin(angle));
}

vec2 probeOrigin(ivec2 probe) {
  return clamp((vec2(probe) + 0.5) * uSpacing + uProbePhase, vec2(0.0), ZONE - 0.5);
}

vec2 marchRay(vec2 origin, vec2 direction) {
  float t = uInterval.x;
  // c0–c1 have 2×2 and 4×4 ray tiles. Keep their near-field sampling at 1 px.
  float minStep = uRaySide <= 4 ? 1.0 : clamp(0.5 * uSpacing, 1.0, 3.0);
  // At least one pixel per step. 912 steps cover the zone diagonal.
  for (int step = 0; step < 912; ++step) {
    if (t >= uInterval.y) break;
    vec2 p = origin + t * direction;
    if (any(lessThan(p, vec2(0.0))) || any(greaterThanEqual(p, ZONE))) return vec2(t, 2.0);
    ivec2 texel = ivec2(p);
    if (texelFetch(uGeometry, texel, 0).a > 0.5) {
      return vec2(t, 1.0);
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
      if (occupied(uGeometry, middleTexel)) return vec2(t + 0.5 * advance, 1.0);
    }
    t += advance;
  }
  return vec2(uInterval.y, 0.0);
}

