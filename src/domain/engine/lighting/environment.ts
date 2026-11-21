import type { LinearColor } from "./color";

type WritableColor = { -readonly [Channel in keyof LinearColor]: LinearColor[Channel] };

/** Linear radiance. The sun rises toward negative world Y, on the right. */
export interface Environment {
  horizon: WritableColor;
  zenith: WritableColor;
  sun: WritableColor;
  sunAngle: number;
}

export function createEnvironment(): Environment {
  return {
    horizon: { r: 0, g: 0, b: 0 },
    zenith: { r: 0, g: 0, b: 0 },
    sun: { r: 0, g: 0, b: 0 },
    sunAngle: 0,
  };
}

// The same angular falloff is used by the RC escape path in sky.glsl.
export const SUN_OUTER_COSINE = Math.cos(6 * Math.PI / 180);
export const SUN_INNER_COSINE = Math.cos(1.5 * Math.PI / 180);

/** Sample a unit direction in world coordinates (positive Y points down). */
export function environmentRadiance(
  environment: Environment, x: number, y: number, out: WritableColor = { r: 0, g: 0, b: 0 },
): LinearColor {
  if (y >= 0) {
    out.r = out.g = out.b = 0;
    return out;
  }
  const { horizon, zenith, sun, sunAngle } = environment;
  const altitude = -y;
  const alignment = x * Math.cos(sunAngle) + altitude * Math.sin(sunAngle);
  const t = Math.max(0, Math.min(1, (alignment - SUN_OUTER_COSINE) / (SUN_INNER_COSINE - SUN_OUTER_COSINE)));
  const disc = t * t * (3 - 2 * t);
  out.r = horizon.r + (zenith.r - horizon.r) * altitude + sun.r * disc;
  out.g = horizon.g + (zenith.g - horizon.g) * altitude + sun.g * disc;
  out.b = horizon.b + (zenith.b - horizon.b) * altitude + sun.b * disc;
  return out;
}
