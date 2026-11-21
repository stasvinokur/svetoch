#version 300 es
precision highp float;
precision highp int;
layout(location = 0) in vec4 aRect;
layout(location = 1) in vec4 aTint;
layout(location = 2) in float aFlags;
uniform vec2 uZone;
out vec2 vUV;
flat out vec4 vTint;
flat out int vFlags;

void main() {
  vUV = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vTint = aTint;
  vFlags = int(aFlags);
  gl_Position = vec4((aRect.xy + vUV * aRect.zw) / uZone * 2.0 - 1.0, 0.0, 1.0);
}
