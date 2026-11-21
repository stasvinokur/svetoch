uniform bool uMarkers;
flat in vec3 vColor;
flat in int vKind;
out vec4 oScreen;

void main() {
  if (!uMarkers) {
    oScreen = vec4(vColor, 1.0);
    return;
  }
  vec2 point = abs(gl_PointCoord - 0.5);
  if (vKind == 1 && dot(point, point) <= 0.24) oScreen = vec4(1.0, 0.94, 0.76, 1.0);
  else if (vKind == 2 && max(point.x, point.y) - min(point.x, point.y) < 0.16) {
    oScreen = vec4(0.40, 0.88, 1.0, 1.0);
  } else if (vKind == 0 && max(point.x, point.y) > 0.30) {
    oScreen = vec4(0.65, 0.72, 0.80, 1.0);
  } else discard;
}
