import type { LightingPreset } from "@domain/engine/lighting/cascade-config";

const MAX_PIXELS = 2_100_000;

export function canvasResolution(width: number, height: number, deviceDpr: number, preset: LightingPreset, half: boolean) {
  const cap = preset === "high" ? 2 : Math.sqrt(MAX_PIXELS / Math.max(1, width * height));
  const dpr = Math.min(deviceDpr, cap) * (half ? 0.5 : 1);
  return { dpr, width: Math.max(1, Math.floor(width * dpr)), height: Math.max(1, Math.floor(height * dpr)) };
}
