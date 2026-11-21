in vec2 vDisk;
flat in vec3 vEmission;
flat in float vSignedRadius;
#ifdef CAVE_MATERIALS
uniform vec2 uZone;
uniform sampler2D uWorld;
uniform sampler2D uPalette;
uniform ivec2 uZoneOrigin;
#ifdef OUTDOOR_SKY
uniform int uOpenAir;
#endif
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
  bool visibleDisk = vSignedRadius < 0.0;
  float radial = sqrt(radiusSquared);
  vec2 payload = vec2(128.0 / 255.0);
  if (visibleDisk) {
    // RG8 points to the backdrop beyond the disk, with room for quantization.
    vec2 outward = radial > 0.0 ? vDisk / radial : vec2(1.0, 0.0);
    float toBackdrop = (1.0 - radial) * -vSignedRadius + 3.0;
    payload = clamp((gl_FragCoord.xy + outward * toBackdrop) / uZone, 0.0, 1.0);
  }
  // B marks a GI disk and stores its radial coordinate for the surface resolve.
  float occupied = 1.0;
#ifdef OUTDOOR_SKY
  // Both values are occupied for tracing; P9 distinguishes disks over open air.
  if (id == uOpenAir) occupied = 0.75;
#endif
  oGeometry = vec4(payload, 0.5 + 0.5 * radial, occupied);
  oEmission = vec4(encodeRadiance(vEmission), visibleDisk ? 0.0 : 1.0);
#else
  oAlbedo = vec4(0.0);
  oGeometry = vec4(vec2(128.0 / 255.0), 0.0, 1.0);
  oEmission = vec4(encodeRadiance(vEmission), 1.0);
#endif
}
