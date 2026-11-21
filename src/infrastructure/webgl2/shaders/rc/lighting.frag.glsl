uniform sampler2D uGeometry;
uniform sampler2D uAlbedo;
uniform sampler2D uEmission;
uniform sampler2D uIrradiance;
uniform sampler2D uDistance;
uniform float uSpacing;
uniform vec2 uProbePhase;
out vec4 oColor;

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  vec4 geometry = texelFetch(uGeometry, texel, 0);
  vec3 albedo = texelFetch(uAlbedo, texel, 0).rgb;
  vec3 emissive = decodeRay(texelFetch(uEmission, texel, 0)).rgb;
  vec2 sampleAt = gl_FragCoord.xy;
  float rim = 1.0;
  if (geometry.a > 0.5) {
    vec2 normal = (geometry.rg * 255.0 - 128.0) / 127.0;
    sampleAt += normal * (uSpacing + 1.0);
    float depth = -unpackDistance(texelFetch(uDistance, texel / JFA_SCALE, 0));
    rim = mix(1.0, 0.18, smoothstep(2.0, 10.0, depth));
  }
  vec3 irradiance = sampleBlock(uIrradiance, ivec2(0), textureSize(uIrradiance, 0),
                                (sampleAt - uProbePhase) / uSpacing).rgb * rim;
  oColor = vec4(encodeRadiance(albedo * irradiance + emissive), 1.0);
}
