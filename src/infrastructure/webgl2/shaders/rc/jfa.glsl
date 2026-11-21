bool occupied(sampler2D materials, ivec2 p) {
  return all(greaterThanEqual(p, ivec2(0))) && all(lessThan(p, ivec2(ZONE))) &&
         texelFetch(materials, p, 0).a > 0.5;
}

// Store integer pixel indices exactly, including on the RGBA8 path.
vec4 packSeed(ivec2 seed) {
#if BYTE_FORMAT
  ivec2 v = seed + 1;
  return vec4(v.x & 255, v.x >> 8, v.y & 255, v.y >> 8) / 255.0;
#else
  return vec4(vec2(seed), 0.0, 1.0);
#endif
}

ivec2 unpackSeed(vec4 color) {
#if BYTE_FORMAT
  ivec4 v = ivec4(round(color * 255.0));
  return ivec2(v.r + (v.g << 8), v.b + (v.a << 8)) - 1;
#else
  return ivec2(color.rg);
#endif
}

vec4 packDistance(float distanceToSeed) {
#if BYTE_FORMAT
  int v = int(floor(distanceToSeed * 64.0)) + 32768;
  return vec4(float(v & 255) / 255.0, float(v >> 8) / 255.0, 0.0, 1.0);
#else
  return vec4(distanceToSeed, 0.0, 0.0, 1.0);
#endif
}

float unpackDistance(vec4 color) {
#if BYTE_FORMAT
  ivec2 v = ivec2(round(color.rg * 255.0));
  return float(v.r + (v.g << 8) - 32768) / 64.0;
#else
  return color.r;
#endif
}
