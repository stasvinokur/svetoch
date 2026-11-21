#version 300 es

layout (location = 0) in vec4 aRect;
layout (location = 1) in vec4 aColor;
layout (location = 2) in vec2 aCorner;

uniform vec2 uCamera;
uniform vec2 uResolution;

out vec4 vColor;

void main() {
    vec2 position = aRect.xy + aCorner * aRect.zw - uCamera;
    vec2 clip = position / uResolution * vec2(2.0, -2.0) + vec2(-1.0, 1.0);
    gl_Position = vec4(clip, 0.0, 1.0);
    vColor = aColor;
}
