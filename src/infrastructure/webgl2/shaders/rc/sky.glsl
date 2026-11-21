uniform vec3 uSky;
#ifdef OUTDOOR_SKY
uniform bool uDirectionalSky;
uniform vec3 uZenith;
uniform vec3 uSunRadiance;
uniform vec2 uSunDirection;

vec3 skyRadiance(vec2 direction) {
  if (!uDirectionalSky) return uSky;
  if (direction.y >= 0.0) return vec3(0.0);
  float sun = smoothstep(SUN_OUTER, SUN_INNER, dot(direction, uSunDirection));
  return mix(uSky, uZenith, -direction.y) + sun * uSunRadiance;
}
#else
vec3 skyRadiance(vec2 direction) {
  return uSky;
}
#endif
