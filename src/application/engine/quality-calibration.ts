import { LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { TimerReliability } from "../ports/frame-metrics";

export const GPU_BUDGET_MS = 9;
const TIERS: readonly LightingPreset[] = ["high", "medium", "low", "potato"];
const REFERENCE_PIXELS = 1920 * 1080;
const REFERENCE_RC_SHARE = 2.8 / 4.65;
const FULL_JFA_WORK = 0.35 + 3.63 + 0.29;
const HALF_JFA_WORK = 0.24 + 0.86 + 0.07;
const JFA_AREA_WORK = (FULL_JFA_WORK - HALF_JFA_WORK) / (1 - 0.25);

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

export function rcWork(config: { baseSpacing: number; count: number; jfaScale: number; upperPeriod: number }): number {
  const lower = Math.ceil(config.count / 2);
  const active = lower + (config.count - lower) / config.upperPeriod;
  const density = (4 / config.baseSpacing) ** 2;
  const fullJfa = config.jfaScale === 1;
  // UHD 730, Low and old Medium (Δ0=2). JFA fits a fixed cost plus SDF area.
  const jfa = FULL_JFA_WORK - JFA_AREA_WORK * (1 - 1 / config.jfaScale ** 2);
  // P6 per atlas and P7 per upper atlas, normalized to Low's probe density.
  const trace = active * (fullJfa ? 3.94 / (5 * 4) : 1.04 / 4);
  const merge = (active - 1) * (fullJfa ? 0.78 / (4 * 4) : 0.10 / 3);
  return jfa + density * (trace + merge + 0.06); // P8 uses only the base grid.
}

function outputWork(pixels: number): number {
  // P1, P2 and P9 use the fixed lighting grid. P11 scales with canvas pixels.
  return 1.21 + 0.01 + 0.56 + pixels / REFERENCE_PIXELS;
}

const REFERENCE_REST = rcWork(LIGHTING_PRESETS.low) * (1 / REFERENCE_RC_SHARE - 1);
const REFERENCE_OUTPUT = outputWork(REFERENCE_PIXELS);

export function frameWork(preset: LightingPreset, pixels: number): number {
  // For live total GPU timings, reserve the larger RC share from the Low sync run.
  return rcWork(LIGHTING_PRESETS[preset]) + REFERENCE_REST * outputWork(pixels) / REFERENCE_OUTPUT;
}

export function predictedFrame(sample: CalibrationSample, preset: LightingPreset, pixels: number): number {
  if (sample.rcMs === null) return sample.frameMs * frameWork(preset, pixels) / frameWork(sample.preset, sample.pixels);
  const rc = Math.min(sample.rcMs, sample.frameMs);
  const rest = sample.frameMs - rc;
  return rc * rcWork(LIGHTING_PRESETS[preset]) / rcWork(LIGHTING_PRESETS[sample.preset])
    + rest * outputWork(pixels) / outputWork(sample.pixels);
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
