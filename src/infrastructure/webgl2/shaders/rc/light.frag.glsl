in vec2 vDisk;
flat in vec3 vEmission;
layout(location = 0) out vec4 oAlbedo;
layout(location = 1) out vec4 oGeometry;
layout(location = 2) out vec4 oEmission;

void main() {
  if (dot(vDisk, vDisk) > 1.0) discard;
  oAlbedo = vec4(0.0);
  oGeometry = vec4(vec2(128.0 / 255.0), 0.0, 1.0);
  oEmission = vec4(encodeRadiance(vEmission), 1.0);
}
