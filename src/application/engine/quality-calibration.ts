import { LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { TimerReliability } from "../ports/frame-metrics";

export const GPU_BUDGET_MS = 9;
const TIERS: readonly LightingPreset[] = ["high", "medium", "low", "potato"];

export function guessQuality(renderer: string, browser: string): { preset: LightingPreset; software: boolean } {
  const software = /swiftshader|llvmpipe|basic render driver|software rasterizer/i.test(renderer);
  if (software || /mali|adreno|powervr/i.test(renderer) || /iphone|ipad|ipod|macintosh.*mobile/i.test(browser)) {
    return { preset: "potato", software };
  }
  if (/iris.*xe|\bxe\b/i.test(renderer)) return { preset: "medium", software };
  if (/intel.*\b(?:hd|uhd)\b/i.test(renderer)) return { preset: "low", software };
  return { preset: "medium", software };
}

export function classifyTimers(gpuMs: number | null, syncMs: number): TimerReliability {
  if (gpuMs === null || !Number.isFinite(gpuMs) || gpuMs < 0 || !Number.isFinite(syncMs) || syncMs <= 0) {
    return "unverified";
  }
  return gpuMs > 2 * syncMs || syncMs > 2 * gpuMs ? "unreliable" : "reliable";
}

export interface CalibrationSample {
  readonly preset: LightingPreset;
  readonly rcMs: number | null;
  readonly frameMs: number;
  readonly pixels: number;
}

function rcWork(preset: LightingPreset): number {
  const config = LIGHTING_PRESETS[preset];
  const active = Math.ceil(config.count / 2);
  const averageCascades = active + (config.count - active) / config.upperPeriod;
  // JFA scales with SDF area, trace and merge with samples in the active atlases.
  return 2 / config.jfaScale ** 2 + 1.6 * averageCascades / config.baseSpacing ** 2;
}

export function predictedFrame(sample: CalibrationSample, preset: LightingPreset, pixels: number): number {
  if (sample.rcMs === null) return sample.frameMs;
  const rc = Math.min(sample.rcMs, sample.frameMs);
  const rest = sample.frameMs - rc;
  return rc * rcWork(preset) / rcWork(sample.preset)
    + rest * Math.max(1, pixels / sample.pixels);
}

export function choosePreset(samples: readonly CalibrationSample[], pixels: (preset: LightingPreset) => number): LightingPreset {
  for (let i = 0; i < TIERS.length; i++) {
    const preset = TIERS[i];
    const exact = samples.find((sample) => sample.preset === preset);
    const nearest = exact ?? samples.reduce<CalibrationSample | undefined>((best, sample) => {
      if (sample.rcMs === null) return best;
      return !best || Math.abs(TIERS.indexOf(sample.preset) - i) < Math.abs(TIERS.indexOf(best.preset) - i) ? sample : best;
    }, undefined);
    if (nearest && predictedFrame(nearest, preset, pixels(preset)) <= GPU_BUDGET_MS) return preset;
  }
  return "potato";
}
