uniform sampler2D uGeometry;
uniform sampler2D uAlbedo;
uniform sampler2D uEmission;
uniform sampler2D uIrradiance;
uniform sampler2D uDistance;
#ifdef CAVE_MATERIALS
uniform sampler2D uSeeds;
#endif
uniform float uSpacing;
uniform vec2 uProbePhase;
out vec4 oColor;

#ifdef OUTDOOR_SKY
uniform vec3 uSkyView; // lighting origin XY and integer camera X

float ridge(float x) {
  return abs(fract(x) - 0.5) * 2.0;
}

vec3 skyBackdrop(vec2 world) {
  if (!uDirectionalSky) return uSky;
  vec2 p = floor(world);
  const float horizon = 324.0;
  float cameraX = uSkyView.z;
  float elevation = clamp((horizon - p.y) / 300.0, 0.0, 1.0);
  vec3 color = mix(uSky, uZenith, elevation);
  vec2 delta = vec2(p.x - cameraX - 0.77 * VIEW.x, p.y - horizon - 270.0 * uSunDirection.y / uSunDirection.x);
  float radius2 = dot(delta, delta);
  color += uSunRadiance * ((1.0 - smoothstep(42.0, 68.0, radius2))
           + 0.035 * (1.0 - smoothstep(0.0, 4900.0, radius2)));

  // Two distant ridges with parallax, clipped by the foreground material map.
  float farX = p.x - 0.72 * cameraX;
  float edge = 311.0 - 35.0 * ridge(farX / 337.0) - 13.0 * ridge(farX / 121.0 + 0.37);
  if (p.y > edge) color = mix(uSky * 0.27, uZenith, 0.44);
  float nearX = p.x - 0.53 * cameraX;
  edge = 358.0 - 52.0 * ridge(nearX / 417.0 + 0.41) - 18.0 * ridge(nearX / 164.0);
  if (p.y > edge) color = mix(uSky * 0.13, uZenith, 0.23);
  return color;
}
#endif

void main() {
  ivec2 texel = ivec2(gl_FragCoord.xy);
  vec4 geometry = texelFetch(uGeometry, texel, 0);
#ifdef OUTDOOR_SKY
  if (geometry.b > 0.2 && geometry.b < 0.3) {
    oColor = vec4(encodeRadiance(skyBackdrop(gl_FragCoord.xy + uSkyView.xy)), 1.0);
    return;
  }
#ifdef CAVE_MATERIALS
  if (geometry.b > 0.49 && geometry.a < 0.875) {
    vec3 backdrop = skyBackdrop(gl_FragCoord.xy + uSkyView.xy);
    vec4 emission = decodeRay(texelFetch(uEmission, texel, 0));
    if (emission.a < 0.5) {
      float glow = mix(0.3, 0.06, smoothstep(0.5, 1.0, geometry.b));
      backdrop += emission.rgb * glow;
    }
    // For a regular flare, P10 draws the bright sprite over the sky.
    oColor = vec4(encodeRadiance(backdrop), 1.0);
    return;
  }
#endif
#endif
  vec3 albedo = texelFetch(uAlbedo, texel, 0).rgb;
  vec4 emission = decodeRay(texelFetch(uEmission, texel, 0));
  vec3 emissive = emission.rgb;
  vec2 sampleAt = gl_FragCoord.xy;
  float rim = 1.0;
#ifdef CAVE_MATERIALS
  if (geometry.b > 0.49) {
    if (emission.a < 0.5) {
      // A visible disk adds colored emission over the nearby backdrop.
      vec2 sceneSize = vec2(textureSize(uAlbedo, 0));
      vec2 backdropAt = min(floor(geometry.rg * sceneSize) + 0.5, sceneSize - 0.5);
      vec3 backdrop = texelFetch(uAlbedo, ivec2(backdropAt), 0).rgb
                    * sampleBlock(uIrradiance, ivec2(0), textureSize(uIrradiance, 0),
                                  (backdropAt - uProbePhase) / uSpacing).rgb;
      float glow = mix(0.3, 0.06, smoothstep(0.5, 1.0, geometry.b));
      oColor = vec4(encodeRadiance(backdrop + emissive * glow), 1.0);
      return;
    }
    // The visible source is drawn in P10. Keep diffuse light on the back wall under the GI disk.
    emissive = vec3(0.0);
    rim = mix(0.72, 0.51, smoothstep(0.5, 1.0, geometry.b));
  } else if (geometry.a > 0.5) {
    ivec2 cell = texel / JFA_SCALE;
    float depth = abs(unpackDistance(texelFetch(uDistance, cell, 0)));
    if (depth < 11.0) {
      ivec2 seed = unpackSeed(texelFetch(uSeeds, cell, 0));
      bool hasSeed = seed.x >= 0;
      vec4 surface = hasSeed ? texelFetch(uGeometry, seed, 0) : geometry;
      vec2 normal = (surface.rg * 255.0 - 128.0) / 127.0;
      if (hasSeed && surface.b < 0.49 && dot(normal, normal) > 0.25) {
        sampleAt = vec2(seed) + 0.5 + normal * (uSpacing + 1.5);
      } else {
        normal = (geometry.rg * 255.0 - 128.0) / 127.0;
        sampleAt += normal * (uSpacing + depth + 1.5);
      }
    }
    rim = mix(1.0, 0.05, smoothstep(2.5, 11.0, depth));
  }
#else
  if (geometry.a > 0.5) {
    vec2 normal = (geometry.rg * 255.0 - 128.0) / 127.0;
    sampleAt += normal * (uSpacing + 1.0);
    float depth = -unpackDistance(texelFetch(uDistance, texel / JFA_SCALE, 0));
    rim = mix(1.0, 0.18, smoothstep(2.0, 10.0, depth));
  }
#endif
  vec3 irradiance = sampleBlock(uIrradiance, ivec2(0), textureSize(uIrradiance, 0),
                                (sampleAt - uProbePhase) / uSpacing).rgb * rim;
  oColor = vec4(encodeRadiance(albedo * irradiance + emissive), 1.0);
}
