vec3 encodeRadiance(vec3 color) {
#if BYTE_FORMAT
  return sqrt(clamp(color / 16.0, 0.0, 1.0));
#else
  return color;
#endif
}

vec4 decodeRay(vec4 value) {
#if BYTE_FORMAT
  value.rgb = value.rgb * value.rgb * 16.0;
#endif
  return value;
}

// local is expressed in block texels, with centers at half-integers.
vec4 sampleBlock(sampler2D image, ivec2 origin, ivec2 size, vec2 local) {
  local = clamp(local, vec2(0.5), vec2(size) - 0.5);
#if BYTE_FORMAT
  // Interpolate after decoding to keep filtering in linear light.
  vec2 position = local - 0.5;
  ivec2 low = ivec2(position);
  ivec2 high = min(low + 1, size - 1);
  vec2 weight = fract(position);
  vec4 lo = mix(decodeRay(texelFetch(image, origin + low, 0)),
                decodeRay(texelFetch(image, origin + ivec2(high.x, low.y), 0)), weight.x);
  vec4 hi = mix(decodeRay(texelFetch(image, origin + ivec2(low.x, high.y), 0)),
                decodeRay(texelFetch(image, origin + high, 0)), weight.x);
  return mix(lo, hi, weight.y);
#else
  return texture(image, (vec2(origin) + local) / vec2(textureSize(image, 0)));
#endif
}
