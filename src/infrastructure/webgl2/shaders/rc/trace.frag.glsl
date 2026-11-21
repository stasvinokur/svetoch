uniform sampler2D uAlbedo;
uniform sampler2D uEmission;
uniform sampler2D uPrevious;
uniform ivec2 uGrid;
uniform float uBaseSpacing;
uniform bool uBounce;
uniform vec2 uHistoryOffset;
uniform vec2 uHistoryPhase;
out vec4 oRay;
uniform vec3 uSky;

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

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  ivec2 tile = texel / uGrid;
  int ray = tile.x + tile.y * uRaySide;
  vec2 direction = rayDirection(ray);
  vec2 origin = probeOrigin(texel % uGrid);
  vec2 endpoint = marchRay(origin, direction);
  vec2 p = origin + endpoint.x * direction;
  vec4 result = endpoint.y == 1.0 ? sampleHit(p, ivec2(p), direction)
    : endpoint.y == 2.0 ? vec4(uSky, 0.0) : vec4(0.0, 0.0, 0.0, 1.0);
  oRay = vec4(encodeRadiance(result.rgb), result.a);
}
