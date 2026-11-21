uniform ivec2 uProbe;
out vec4 oEndpoint;

void main() {
  ivec2 tile = ivec2(gl_FragCoord.xy);
  int ray = tile.x + tile.y * uRaySide;
  vec2 endpoint = marchRay(probeOrigin(uProbe), rayDirection(ray));
  uint distanceCode = uint(round(65535.0 * clamp(endpoint.x / uInterval.y, 0.0, 1.0)));
  oEndpoint = vec4(float(distanceCode >> 8u), float(distanceCode & 255u), endpoint.y, 255.0) / 255.0;
}
