uniform sampler2D uWorld;
uniform sampler2D uPalette;
uniform ivec2 uZoneOrigin;
layout(location = 0) out vec4 oAlbedo;
layout(location = 1) out vec4 oGeometry;
layout(location = 2) out vec4 oEmission;

int materialAt(ivec2 p) {
  if (any(lessThan(p, ivec2(0))) || any(greaterThanEqual(p, textureSize(uWorld, 0)))) return 0;
  return int(round(texelFetch(uWorld, p, 0).r * 255.0));
}

float solidAt(ivec2 p) {
  return texelFetch(uPalette, ivec2(materialAt(p), 1), 0).a;
}

void main() {
  ivec2 p = ivec2(gl_FragCoord.xy) + uZoneOrigin;
  int id = materialAt(p);
  vec4 material = texelFetch(uPalette, ivec2(id, 0), 0);
  vec4 emission = texelFetch(uPalette, ivec2(id, 1), 0);
  vec2 normal = vec2(0.0);
  if (emission.a > 0.5) {
    normal = vec2(
      solidAt(p - ivec2(2, 0)) - solidAt(p + ivec2(2, 0)),
      solidAt(p - ivec2(0, 2)) - solidAt(p + ivec2(0, 2)));
    if (dot(normal, normal) > 0.0) normal = normalize(normal);
  }
  vec2 cell = floor(vec2(p) * 0.5);
  float grain = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
  float shade = 0.88 + 0.12 * grain;
  oAlbedo = vec4(material.rgb * shade, material.a);
  oGeometry = vec4((128.0 + 127.0 * normal) / 255.0, 0.0, emission.a);
  oEmission = vec4(encodeRadiance(emission.rgb), 1.0);
}
