uniform sampler2D uAtlas;
uniform sampler2D uDirections0;
uniform sampler2D uDirections1;
uniform sampler2D uDirections2;
uniform float uSpacing;
uniform vec2 uProbePhase;
in vec2 vUV;
flat in vec4 vTint;
flat in int vFlags;
out vec4 oColor;

const int FLARE = 0;
const int CANDLE = 8;
const int BEACON = 9;
const int FIREFLY = 10;
const int CRYSTAL = 11;

const vec3 PALETTE[6] = vec3[6](
  vec3(0.0), vec3(0.18, 0.22, 0.28), vec3(0.62, 0.68, 0.77),
  vec3(0.81, 0.72, 0.57), vec3(0.38, 0.43, 0.48), vec3(0.35, 0.24, 0.19)
);

vec4 decodePacked(vec4 value) {
#if BYTE_FORMAT
  return value * value * 16.0;
#else
  return value;
#endif
}

vec4 sampleDirections(sampler2D image, vec2 local) {
  ivec2 size = textureSize(image, 0);
  local = clamp(local, vec2(0.5), vec2(size) - 0.5);
#if BYTE_FORMAT
  vec2 p = local - 0.5;
  ivec2 a = ivec2(p);
  ivec2 b = min(a + 1, size - 1);
  vec2 w = fract(p);
  return mix(
    mix(decodePacked(texelFetch(image, a, 0)), decodePacked(texelFetch(image, ivec2(b.x, a.y), 0)), w.x),
    mix(decodePacked(texelFetch(image, ivec2(a.x, b.y), 0)), decodePacked(texelFetch(image, b, 0)), w.x), w.y);
#else
  return texture(image, local / vec2(size));
#endif
}

vec3 candle(vec3 tint) {
  ivec2 p = ivec2(vUV * vec2(5.0, 14.0));
  int side = abs(p.x - 2);
  if (p.y < 5) {
    if (side > ((p.y >= 2 && p.y <= 3) ? 1 : 0)) discard;
    float core = side == 0 && p.y > 0 ? 1.7 : 0.45;
    return (tint * 3.1 + vec3(core, core * 0.65, core * 0.24)) * vTint.a;
  }
  if (p.y == 5) {
    if (side > 0) discard;
    return vec3(0.18, 0.059, 0.018);
  }
  if (side > 1 && p.y < 13) discard;
  float waxShade = (1.0 - 0.077 * float(p.y - 6)) * (side == 0 ? 1.0 : 0.57);
  return (vec3(0.11, 0.073, 0.037) + tint * 0.43 * vTint.a) * waxShade;
}

vec3 beacon(vec3 tint) {
  ivec2 p = abs(ivec2(vUV * vec2(3.0, 5.0)) - ivec2(1, 2));
  if (p.x + p.y > 2) discard;
  return (tint * (p.x + p.y == 0 ? 4.2 : 1.1)) * vTint.a;
}

vec3 firefly(vec3 tint) {
  ivec2 p = ivec2(vUV * 2.0);
  if (p.x + p.y == 2) discard;
  return tint * (p.x + p.y == 0 ? 3.6 : 0.45) * vTint.a;
}

vec3 crystal(vec3 tint) {
  vec2 p = floor(vUV * vec2(11.0, 15.0)) - vec2(5.0, 7.0);
  if (abs(p.x) > min((p.y + 7.0) * 0.78, (7.0 - p.y) * 1.45)) discard;
  float facet = p.x < floor(p.y * 0.18) ? 0.9 : 0.36;
  if (p.x == floor(p.y * 0.18)) facet = 1.65;
  float glow = max(0.0, (vTint.a - 0.08) / 0.92);
  return tint * facet * (0.025 + 3.65 * glow) + vec3(0.18, 0.22, 0.25) * glow * glow * facet;
}

void main() {
  if (vFlags == CRYSTAL) {
    oColor = vec4(encodeRadiance(crystal(pow(vTint.rgb, vec3(2.2)))), 1.0);
    return;
  }
  if (vFlags == FLARE) {
    vec2 pixel = abs(floor(vUV * 3.0) - 1.0);
    if (pixel.x + pixel.y > 1.0) discard;
    float core = 1.0 - pixel.x - pixel.y;
    vec3 tint = pow(vTint.rgb, vec3(2.2));
    oColor = vec4(encodeRadiance((tint * 13.0 + core * 2.0) * vTint.a), 1.0);
    return;
  }

  if (vFlags >= CANDLE && vFlags <= FIREFLY) {
    vec3 tint = pow(vTint.rgb, vec3(2.2));
    vec3 color = vFlags == CANDLE ? candle(tint) : vFlags == BEACON ? beacon(tint) : firefly(tint);
    oColor = vec4(encodeRadiance(color), 1.0);
    return;
  }

  ivec2 texel = ivec2(vUV * vec2(8.0, 16.0));
  bool flipped = (vFlags & 4) != 0;
  if (flipped) texel.x = 7 - texel.x;
  texel.y += ((vFlags & 3) - 1) * 16;
  vec4 data = texelFetch(uAtlas, texel, 0);
  if (data.a < 0.5) discard;

  vec2 n = (data.rg * 255.0 - 128.0) / 127.0;
  if (flipped) n.x = -n.x;
  float z = sqrt(max(0.0, 1.0 - dot(n, n)));
  vec2 local = (gl_FragCoord.xy - uProbePhase) / uSpacing;
  vec4 a = sampleDirections(uDirections0, local);
  vec4 b = sampleDirections(uDirections1, local);
  vec4 c = sampleDirections(uDirections2, local);
  // Same angular centers as the c0 trace: down-right, down-left, up-left, up-right.
  vec4 weights = max(vec4(0.0), 0.70710678 * vec4(n.x + n.y, -n.x + n.y, -n.x - n.y, n.x - n.y)
                     + 0.26 * z);
  vec3 light = a.rgb * weights.x + vec3(a.a, b.rg) * weights.y
             + vec3(b.ba, c.r) * weights.z + c.gba * weights.w;
  vec3 albedo = PALETTE[int(round(data.b * 255.0))];
  oColor = vec4(encodeRadiance(albedo * (light * 0.65 + vec3(0.009, 0.011, 0.016))), 1.0);
}
