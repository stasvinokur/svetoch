uniform sampler2D uIrradiance;
out vec4 oPixel;

void main() {
  oPixel = fract(texelFetch(uIrradiance, ivec2(0), 0) * 0.125);
}
