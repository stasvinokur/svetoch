uniform sampler2D uTexture;
uniform vec2 uOutput;
uniform vec2 uViewOffset;
uniform int uMode;
uniform vec2 uGrid;
out vec4 oScreen;

const int ALBEDO = 0;
const int DISTANCE = 2;
const int CASCADE = 3;
const int JUMP = 4;
const int NORMALS = 5;

vec3 srgb(vec3 color) {
  return mix(1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055, 12.92 * color,
             lessThanEqual(color, vec3(0.0031308)));
}

vec3 toneMap(vec3 radiance) {
  return srgb(radiance / (1.0 + radiance));
}

vec3 cascadeColor(vec4 ray) {
  // Preserve hue and expand weak radiance, including the smallest RGBA8 values.
  float peak = max(ray.r, max(ray.g, ray.b));
  float compressed = min(log2(1.0 + 512.0 * peak) / log2(2049.0), 1.0);
  vec3 color = srgb(ray.rgb * (compressed / max(peak, 1e-6)));
  // Alpha is transmittance. Make terminated rays visible even at zero radiance.
  vec3 background = mix(vec3(0.23, 0.29, 0.33), vec3(0.038, 0.060, 0.080), ray.a);
  return mix(background, vec3(1.0), color);
}

vec3 distanceColor(float distanceToWall) {
  // Thin isolines at 12 world-pixel intervals on both sides of the wall.
  float band = fract(abs(distanceToWall) / 12.0);
  float line = 1.0 - smoothstep(0.04, 0.13, min(band, 1.0 - band));
  vec3 base = distanceToWall < 0.0 ? vec3(0.70, 0.30, 0.17) : vec3(0.12, 0.54, 0.66);
  return mix(base * (0.52 + 0.48 * band), vec3(0.84, 0.94, 0.94), line * 0.64);
}

void main() {
  vec2 screenPixel = vec2(gl_FragCoord.x, uOutput.y - gl_FragCoord.y);
  ivec2 size = textureSize(uTexture, 0);
  if (uMode == CASCADE) {
    vec2 atlasSize = vec2(size);
    float scale = min(uOutput.x / atlasSize.x, uOutput.y / atlasSize.y);
    vec2 pixel = (screenPixel - uOutput * 0.5) / scale + atlasSize * 0.5;
    if (any(lessThan(pixel, vec2(0.0))) || any(greaterThanEqual(pixel, atlasSize))) {
      oScreen = vec4(0.04, 0.06, 0.08, 1.0);
      return;
    }
    vec3 color = cascadeColor(decodeRay(texelFetch(uTexture, ivec2(pixel), 0)));
    vec2 inTile = mod(pixel, uGrid);
    vec2 edge = min(inTile, uGrid - inTile) * scale;
    float grid = 1.0 - smoothstep(0.0, 0.85, min(edge.x, edge.y));
    oScreen = vec4(mix(color, vec3(0.43, 0.54, 0.62), 0.55 * grid), 1.0);
    return;
  }

  vec2 pixel = screenPixel / uOutput * VIEW + uViewOffset;
  if (uMode == DISTANCE || uMode == JUMP) pixel /= float(JFA_SCALE);
  vec4 value = texelFetch(uTexture, clamp(ivec2(pixel), ivec2(0), size - 1), 0);
  if (uMode == JUMP) {
    ivec2 seed = unpackSeed(value);
    vec3 hue = 0.56 + 0.33 * cos(vec3(0.0, 2.094, 4.189) + dot(vec2(seed), vec2(0.079, 0.133)));
    oScreen = vec4(seed.x < 0 ? vec3(0.04, 0.06, 0.08) : hue, 1.0);
    return;
  }
  if (uMode == NORMALS) {
    vec2 normal = (value.rg * 255.0 - 128.0) / 127.0;
    // Emitter disks pack a backdrop address into RG.
    if (value.b > 0.49 || value.a < 0.5) normal = vec2(0.0);
    oScreen = vec4(normal * 0.5 + 0.5, 1.0 - min(1.0, length(normal)), 1.0);
    return;
  }
  vec3 color = uMode == ALBEDO ? srgb(value.rgb)
    : uMode == DISTANCE ? distanceColor(unpackDistance(value))
    : toneMap(decodeRay(value).rgb);
  oScreen = vec4(color, 1.0);
}
