import { createEnvironment, type Environment } from "@domain/engine/lighting/environment";
import type { LinearColor } from "@domain/engine/lighting/color";

export const SUNRISE_SECONDS = 30;
const ORANGE_SECONDS = 10;
const RAD = Math.PI / 180;

const TWILIGHT: Environment = {
  horizon: { r: 0.024, g: 0.038, b: 0.105 },
  zenith: { r: 0.008, g: 0.015, b: 0.062 },
  sun: { r: 3.6, g: 0.55, b: 0.18 },
  sunAngle: 2 * RAD,
};
const ORANGE: Environment = {
  horizon: { r: 0.62, g: 0.21, b: 0.08 },
  zenith: { r: 0.13, g: 0.20, b: 0.37 },
  sun: { r: 13, g: 4.7, b: 0.85 },
  sunAngle: 13 * RAD,
};
const DAY: Environment = {
  horizon: { r: 0.88, g: 0.66, b: 0.42 },
  zenith: { r: 0.29, g: 0.47, b: 0.75 },
  sun: { r: 15, g: 10.8, b: 4.7 },
  sunAngle: 35 * RAD,
};

function blend(out: Environment["sun"], from: LinearColor, to: LinearColor, t: number): void {
  out.r = from.r + (to.r - from.r) * t;
  out.g = from.g + (to.g - from.g) * t;
  out.b = from.b + (to.b - from.b) * t;
}

/** Deterministic keyframes in linear light. The simulation supplies its reusable output. */
export function sunriseAt(seconds: number, out = createEnvironment()): Environment {
  const early = seconds <= ORANGE_SECONDS;
  const from = early ? TWILIGHT : ORANGE;
  const to = early ? ORANGE : DAY;
  const t = early ? Math.max(0, seconds / ORANGE_SECONDS)
    : Math.min(1, (seconds - ORANGE_SECONDS) / (SUNRISE_SECONDS - ORANGE_SECONDS));
  const eased = t * t * (3 - 2 * t);
  blend(out.horizon, from.horizon, to.horizon, eased);
  blend(out.zenith, from.zenith, to.zenith, eased);
  blend(out.sun, from.sun, to.sun, eased);
  out.sunAngle = from.sunAngle + (to.sunAngle - from.sunAngle) * t;
  return out;
}
