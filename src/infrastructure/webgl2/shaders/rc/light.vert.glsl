#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec3 aDisk;
layout(location = 1) in vec3 aEmission;
uniform vec2 uZone;
out vec2 vDisk;
flat out vec3 vEmission;
flat out float vSignedRadius;
void main() {
  vDisk = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0 - 1.0;
  vEmission = aEmission;
  vSignedRadius = aDisk.z;
  vec2 position = aDisk.xy + vDisk * abs(vSignedRadius);
  gl_Position = vec4(position / uZone * 2.0 - 1.0, 0.0, 1.0);
}
