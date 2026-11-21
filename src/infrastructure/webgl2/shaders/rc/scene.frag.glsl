uniform sampler2D uWorld;
uniform sampler2D uPalette;
uniform ivec2 uZoneOrigin;
uniform int uOutside;
#ifdef OUTDOOR_SKY
uniform int uOpenAir;
#endif
#ifdef CAVE_MATERIALS
uniform int uLiquid;
uniform float uTime;
#endif
layout(location = 0) out vec4 oAlbedo;
layout(location = 1) out vec4 oGeometry;
layout(location = 2) out vec4 oEmission;

int materialAt(ivec2 p) {
#ifdef OUTDOOR_SKY
  ivec2 size = textureSize(uWorld, 0);
  if (p.x >= 0 && p.y < size.y && (p.y < 0 || p.x >= size.x)) return uOpenAir;
#endif
  if (any(lessThan(p, ivec2(0))) || any(greaterThanEqual(p, textureSize(uWorld, 0)))) return uOutside;
  return int(round(texelFetch(uWorld, p, 0).r * 255.0));
}

float solidAt(ivec2 p) {
  return texelFetch(uPalette, ivec2(materialAt(p), 1), 0).a;
}

#ifdef CAVE_MATERIALS
float stoneGrain(ivec2 p) {
  uint seed = uint(p.x) * 1973u + uint(p.y) * 9277u;
  seed = (seed ^ (seed >> 7u)) * 0x9e3779b9u;
  return float(seed >> 24u) / 255.0;
}

float backWallShade(ivec2 p) {
  float x = float(p.x);
  float layer = (float(p.y) + 0.09 * x + 3.0 * sin(x * 0.033)) / 17.0;
  float bedding = stoneGrain(ivec2(int(floor(x / 42.0)), int(floor(layer))));
  float hairline = 1.0 - smoothstep(0.025, 0.12, fract(layer));
  return 0.91 + 0.065 * stoneGrain(p / 4) + 0.065 * bedding
       - 0.085 * hairline * smoothstep(0.3, 0.76, bedding);
}

float liquidDepth(ivec2 p, int id) {
  // The surface lies at the top of the contiguous run of liquid above this pixel.
  int depth = 0;
  for (int shift = 8; shift > 0; shift >>= 1) {
    if (materialAt(p - ivec2(0, depth + shift)) == id) depth += shift;
  }
  return float(depth);
}
#endif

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
#ifdef CAVE_MATERIALS
  float shade = id == 0 ? backWallShade(p) : 0.76 + 0.24 * stoneGrain(p / 2);
  if (id == uLiquid) {
    float depth = liquidDepth(p, id);
    float wave = 0.10 * sin(float(p.x) * 0.12 + uTime * 2.5 + depth * 0.5)
               + 0.05 * sin(float(p.x) * 0.039 - uTime * 1.7);
    float surface = 1.0 - smoothstep(0.5, 2.5, depth);
    float body = 1.0 - smoothstep(0.0, 15.0, depth);
    emission.rgb *= (0.19 + 0.67 * body + 0.52 * surface) * (1.0 + wave);
    shade *= 0.55 + 0.45 * body;
  }
#else
  vec2 cell = floor(vec2(p) * 0.5);
  float grain = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
  float shade = 0.88 + 0.12 * grain;
#endif
  oAlbedo = vec4(material.rgb * shade, material.a);
  float backdrop = 0.0;
#ifdef OUTDOOR_SKY
  // B in [0.5, 1] is reserved for emitter disks.
  if (id == uOpenAir) backdrop = 0.25;
#endif
  oGeometry = vec4((128.0 + 127.0 * normal) / 255.0, backdrop, emission.a);
  oEmission = vec4(encodeRadiance(emission.rgb), 1.0);
}
