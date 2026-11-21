uniform sampler2D uColor;
uniform vec2 uOutput;
uniform vec2 uViewOffset;
out vec4 oScreen;

vec3 srgb(vec3 linearColor) {
  return mix(1.055 * pow(linearColor, vec3(1.0 / 2.4)) - 0.055, 12.92 * linearColor,
             lessThanEqual(linearColor, vec3(0.0031308)));
}

void main() {
  vec2 uv = gl_FragCoord.xy / uOutput;
  vec2 pixel = vec2(uv.x, 1.0 - uv.y) * VIEW + uViewOffset;
  // Hold the center of each enlarged pixel and interpolate near its edges.
  vec2 scale = max(floor(uOutput / VIEW), vec2(1.0));
  vec2 center = fract(pixel) - 0.5;
  vec2 plateau = 0.5 - 0.5 / scale;
  vec2 sampleAt = floor(pixel) + 0.5 + (center - clamp(center, -plateau, plateau)) * scale;
  vec3 color = sampleBlock(uColor, ivec2(0), ivec2(ZONE), sampleAt).rgb;
  uvec2 p = uvec2(gl_FragCoord.xy);
  uint noise = (p.x * 1973u + p.y * 9277u) ^ ((p.x + p.y) * 26699u);
  float dither = (float(noise & 255u) / 255.0 - 0.5) / 255.0;
  oScreen = vec4(srgb(color / (1.0 + color)) + dither, 1.0);
}
