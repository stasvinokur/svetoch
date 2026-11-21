in vec2 vDisk;
flat in vec3 vEmission;
#ifdef CAVE_MATERIALS
uniform sampler2D uWorld;
uniform sampler2D uPalette;
uniform ivec2 uZoneOrigin;
layout(location = 0) out vec4 oGeometry;
layout(location = 1) out vec4 oEmission;
#else
layout(location = 0) out vec4 oAlbedo;
layout(location = 1) out vec4 oGeometry;
layout(location = 2) out vec4 oEmission;
#endif

void main() {
  float radiusSquared = dot(vDisk, vDisk);
  if (radiusSquared > 1.0) discard;
#ifdef CAVE_MATERIALS
  ivec2 p = ivec2(gl_FragCoord.xy) + uZoneOrigin;
  if (any(lessThan(p, ivec2(0))) || any(greaterThanEqual(p, textureSize(uWorld, 0)))) discard;
  int id = int(round(texelFetch(uWorld, p, 0).r * 255.0));
  if (texelFetch(uPalette, ivec2(id, 1), 0).a > 0.5) discard;
  // B marks a GI disk and stores its radial coordinate for the surface resolve.
  oGeometry = vec4(vec2(128.0 / 255.0), 0.5 + 0.5 * sqrt(radiusSquared), 1.0);
#else
  oAlbedo = vec4(0.0);
  oGeometry = vec4(vec2(128.0 / 255.0), 0.0, 1.0);
#endif
  oEmission = vec4(encodeRadiance(vEmission), 1.0);
}
