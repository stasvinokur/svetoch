uniform sampler2D uMerged;
uniform int uSide;
uniform bool uDirections;
layout(location = 0) out vec4 oMean;
layout(location = 1) out vec4 oDirections0;
layout(location = 2) out vec4 oDirections1;
layout(location = 3) out vec4 oDirections2;

void main() {
  ivec2 probe = ivec2(gl_FragCoord.xy);
  ivec2 grid = textureSize(uMerged, 0) / uSide;
  int perQuadrant = uSide * uSide / 4;
  vec3 sum = vec3(0.0);
  vec3 directions[4];
  for (int i = 0; i < 4; i++) {
    vec3 quadrant = vec3(0.0);
    for (int j = 0; j < perQuadrant; j++) {
      int ray = i * perQuadrant + j;
      ivec2 tile = ivec2(ray % uSide, ray / uSide);
      quadrant += decodeRay(texelFetch(uMerged, tile * grid + probe, 0)).rgb;
    }
    vec3 mean = quadrant / float(perQuadrant);
    sum += mean;
    if (uDirections) directions[i] = encodeRadiance(mean);
  }
  oMean = vec4(encodeRadiance(sum * 0.25), 1.0);
  if (uDirections) {
    oDirections0 = vec4(directions[0], directions[1].r);
    oDirections1 = vec4(directions[1].gb, directions[2].rg);
    oDirections2 = vec4(directions[2].b, directions[3]);
  }
}
