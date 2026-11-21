#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;

uniform sampler2D uTrace;
uniform sampler2D uEndpoint;
uniform ivec2 uGrid;
uniform ivec2 uProbe;
uniform int uRaySide;
uniform vec2 uInterval;
uniform float uScale;
uniform vec2 uOrigin;
uniform vec2 uViewOffset;
uniform bool uByte;
uniform bool uMarkers;
flat out vec3 vColor;
flat out int vKind;

void main() {
  int ray = uMarkers ? gl_VertexID : gl_VertexID / 2;
  ivec2 tile = ivec2(ray % uRaySide, ray / uRaySide);
  vec4 endpoint = round(255.0 * texelFetch(uEndpoint, tile, 0));
  float lengthAt = (endpoint.x * 256.0 + endpoint.y) / 65535.0 * uInterval.y;
  vKind = int(endpoint.z);
  float angle = 6.28318530718 * (float(ray) + 0.5) / float(uRaySide * uRaySide);
  vec2 direction = vec2(cos(angle), sin(angle));
  vec3 radiance = texelFetch(uTrace, tile * uGrid + uProbe, 0).rgb;
  if (uByte) radiance = radiance * radiance * 16.0;
  float peak = max(radiance.r, max(radiance.g, radiance.b));
  float intensity = clamp(log2(1.0 + 512.0 * peak) / log2(2049.0), 0.30, 1.0);
  vColor = peak > 0.0 ? pow(radiance * (intensity / peak), vec3(0.45)) : vec3(0.26, 0.31, 0.38);
  float distanceAt = uMarkers || gl_VertexID % 2 == 1 ? lengthAt : uInterval.x;
  vec2 p = (uOrigin + direction * (uScale * distanceAt) - uViewOffset) / vec2(640.0, 360.0);
  gl_Position = vec4(vec2(p.x, 1.0 - p.y) * 2.0 - 1.0, 0.0, 1.0);
  gl_PointSize = 6.0;
}
