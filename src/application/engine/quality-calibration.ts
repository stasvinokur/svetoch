import { LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { TimerReliability } from "../ports/frame-metrics";
import { TARGET_FRAME_MS } from "./frame-pacing";

export const PROMOTION_BUDGET_MS = TARGET_FRAME_MS * 0.85;
export { PROMOTION_BUDGET_MS as GPU_BUDGET_MS };
export const CALIBRATION_PRESETS = ["high", "medium", "low", "potato"] as const;
const REFERENCE_PIXELS = 1920 * 1080;
const FULL_JFA_WORK = 0.35 + 3.63 + 0.29;
const HALF_JFA_WORK = 0.24 + 0.86 + 0.07;
const JFA_AREA_WORK = (FULL_JFA_WORK - HALF_JFA_WORK) / (1 - 0.25);
const MEDIUM_RC_MS = 6.05;
const LOW_RC_MS = 2.8;

export function guessQuality(renderer: string, browser: string, touch = false): { preset: LightingPreset; software: boolean } {
  const masked = /,\s*or similar\b/i.test(renderer);
  const software = !masked && /swiftshader|llvmpipe|basic render driver|software rasterizer/i.test(renderer);
  if (software || /android|iphone|ipad|ipod|macintosh.*mobile/i.test(browser)) {
    return { preset: "potato", software };
  }
  if (masked || /^(?:angle|apple gpu|intel|mesa|mozilla|unknown|(?:webkit )?webgl)?$/i.test(renderer.trim())) {
    return { preset: "low", software };
  }
  if (/mali|adreno|powervr/i.test(renderer)) {
    return { preset: "potato", software };
  }
  if (touch) return { preset: "low", software };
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

export type CalibrationSamples = Readonly<Partial<Record<LightingPreset, CalibrationSample>>>;

export function rcWork(
  config: { baseSpacing: number; count: number; jfaScale: number; upperPeriod: number },
  peak = false,
): number {
  const lower = Math.ceil(config.count / 2);
  const active = peak ? config.count : lower + (config.count - lower) / config.upperPeriod;
  const density = (4 / config.baseSpacing) ** 2;
  // UHD 730: the JFA passes fit a fixed cost plus SDF area.
  const jfa = FULL_JFA_WORK - JFA_AREA_WORK * (1 - 1 / config.jfaScale ** 2);
  const atlasWork = config.jfaScale === 1 ? (MEDIUM_RC_MS - FULL_JFA_WORK) / 5 : (LOW_RC_MS - HALF_JFA_WORK) / 4;
  // P6–P8 grow sublinearly with probe density. The exponent fits the old Δ0=2 Medium.
  return jfa + atlasWork * active * density ** 0.75;
}

function outputWork(pixels: number): number {
  // P1, P2 and P9 use the fixed lighting grid. P11 scales with canvas pixels.
  return 1.21 + 0.01 + 0.56 + pixels / REFERENCE_PIXELS;
}

// Reserve two thirds for RC when only the whole frame is known, for conservative promotions.
const REFERENCE_REST = LOW_RC_MS / 2;
const REFERENCE_OUTPUT = outputWork(REFERENCE_PIXELS);

function frameWork(preset: LightingPreset, pixels: number, peak = false): number {
  return rcWork(LIGHTING_PRESETS[preset], peak) + REFERENCE_REST * outputWork(pixels) / REFERENCE_OUTPUT;
}

export function predictGpuP95(gpuMs: number, from: LightingPreset, pixels: number, to: LightingPreset, nextPixels: number): number {
  // At p95 the Potato sample includes a full update of the upper cascades (one frame in four).
  return gpuMs * frameWork(to, nextPixels, true) / frameWork(from, pixels, true);
}

export function predictedFrame(sample: CalibrationSample, preset: LightingPreset, pixels: number): number {
  if (sample.preset === preset && sample.pixels === pixels) return sample.frameMs;
  if (sample.rcMs === null) return sample.frameMs * frameWork(preset, pixels) / frameWork(sample.preset, sample.pixels);
  const rc = Math.min(sample.rcMs, sample.frameMs);
  const rest = sample.frameMs - rc;
  return rc * rcWork(LIGHTING_PRESETS[preset]) / rcWork(LIGHTING_PRESETS[sample.preset])
    + rest * outputWork(pixels) / outputWork(sample.pixels);
}

export function estimatePresetFrame(samples: CalibrationSamples, preset: LightingPreset, pixels: number): number {
  const exact = samples[preset];
  if (exact) return predictedFrame(exact, preset, pixels);

  const index = CALIBRATION_PRESETS.indexOf(preset);
  let nearest: CalibrationSample | undefined;
  let distance = Infinity;
  for (let i = 0; i < CALIBRATION_PRESETS.length; i++) {
    const sample = samples[CALIBRATION_PRESETS[i]];
    if (sample && Math.abs(index - i) < distance) {
      nearest = sample;
      distance = Math.abs(index - i);
    }
  }
  return nearest ? predictedFrame(nearest, preset, pixels) : Infinity;
}

export function choosePreset(samples: CalibrationSamples): LightingPreset {
  for (const preset of CALIBRATION_PRESETS) {
    if ((samples[preset]?.frameMs ?? Infinity) <= PROMOTION_BUDGET_MS) return preset;
  }
  return "potato";
}
