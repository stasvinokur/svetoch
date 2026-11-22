import { LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import { estimatePresetFrame, frameWork, GPU_BUDGET_MS, predictedFrame, type CalibrationSamples } from "./quality-calibration";

export const QUALITY_STEPS = ["high", "medium", "low", "low", "potato"] as const;
export type QualityStep = 0 | 1 | 2 | 3 | 4;
const MIN_CADENCE_TOLERANCE_MS = 1;

export function parsePreset(value: string | null): LightingPreset | null {
  return value && Object.hasOwn(LIGHTING_PRESETS, value) ? value as LightingPreset : null;
}

export function presetStep(preset: LightingPreset): QualityStep {
  return QUALITY_STEPS.indexOf(preset) as QualityStep;
}

export interface QualityMetrics {
  readonly gpuP95: number | null;
  readonly frameP95: number | null;
  readonly cpuP95: number | null;
  readonly rafP05: number | null;
  readonly rafP95: number | null;
  readonly rafP99: number | null;
  readonly refreshMs: number;
  readonly pacingK: number;
}

export interface QualityPrediction {
  readonly pixels: number;
  readonly nextPixels: number;
  readonly samples: CalibrationSamples;
}

interface Promotion {
  readonly score: number;
  readonly gpu: boolean;
}

export interface QualityState {
  readonly step: QualityStep;
  readonly changedAt: number;
  readonly loweredAt: number;
  readonly overSince: number | null;
  readonly underSince: number | null;
  readonly usingGpu: boolean;
  readonly trial: Promotion | null;
  readonly failed: Readonly<Partial<Record<QualityStep, Promotion>>>;
}

export function initialQuality(step: QualityStep, now: number): QualityState {
  return {
    step, changedAt: now, loweredAt: -Infinity, overSince: null, underSince: null,
    usingGpu: false, trial: null, failed: {},
  };
}

function promotionCost(step: QualityStep, next: QualityStep, gpuMs: number | null, input: QualityPrediction): number {
  const { pixels, nextPixels, samples } = input;
  const currentPreset = QUALITY_STEPS[step];
  const nextPreset = QUALITY_STEPS[next];
  const sample = samples[nextPreset];
  const measured = sample ? predictedFrame(sample, nextPreset, nextPixels) : null;
  // On the way from half to full DPR, keep the conservative area guard for live GPU times.
  if (step === 3) {
    const areaRatio = nextPixels / pixels;
    if (gpuMs !== null) return Math.max(gpuMs * areaRatio, measured ?? 0);
    if (sample?.pixels !== nextPixels) return estimatePresetFrame(samples, currentPreset, pixels) * areaRatio;
  }
  if (measured !== null) return measured;
  if (gpuMs !== null) {
    return gpuMs * frameWork(nextPreset, nextPixels) / frameWork(currentPreset, pixels);
  }
  return estimatePresetFrame(samples, nextPreset, nextPixels);
}

export function qualityPolicy(state: QualityState, m: QualityMetrics, now: number, prediction: QualityPrediction): QualityState {
  const { step, changedAt, loweredAt } = state;
  const throttled = m.rafP05 !== null && m.rafP99 !== null && m.cpuP95 !== null
    && m.rafP05 >= 32.8 && m.rafP99 <= 33.8 && m.cpuP95 < 8;
  const gpuMs = m.gpuP95;
  const usingGpu = gpuMs !== null;
  const over = step < 4 && (gpuMs === null ? !throttled && (m.frameP95 ?? 0) > 18.5 : gpuMs > 11);
  const rafLimit = m.refreshMs + Math.max(MIN_CADENCE_TOLERANCE_MS, m.refreshMs * 0.08);
  const pacedMs = m.refreshMs * m.pacingK;
  const frameLimit = pacedMs + Math.max(MIN_CADENCE_TOLERANCE_MS, pacedMs * 0.1);
  const fallback = m.cpuP95 !== null && m.cpuP95 < 6 && m.rafP95 !== null
    && m.rafP95 <= rafLimit && m.frameP95 !== null
    && m.frameP95 <= (step === 4 ? 1000 / 30 + m.refreshMs : Math.min(18.5, frameLimit));
  const score = gpuMs ?? m.cpuP95 ?? Infinity;
  const nextHigher = (step - 1) as QualityStep;
  const failed = state.failed[nextHigher];
  // A failed trial can be retried after a meaningful improvement on the lower step.
  const retry = !failed || (failed.gpu === usingGpu ? score < failed.score * 0.8 : usingGpu);
  const under = !throttled && step > 0 && retry && (gpuMs === null ? fallback : gpuMs < 6)
    && promotionCost(step, nextHigher, gpuMs, prediction) <= GPU_BUDGET_MS;
  const sameSource = state.usingGpu === usingGpu;
  const overSince = over ? (sameSource ? state.overSince ?? now : now) : null;
  const underSince = under ? (sameSource ? state.underSince ?? now : now) : null;

  if (now - changedAt >= 3000) {
    if (overSince !== null && now - overSince >= 1500) {
      return {
        step: (step + 1) as QualityStep, changedAt: now, loweredAt: now, overSince: null, underSince: null, usingGpu,
        failed: state.trial ? { ...state.failed, [step]: state.trial } : state.failed, trial: null,
      };
    }
    if (underSince !== null && now - underSince >= (usingGpu ? 5000 : 10000)
        && (usingGpu || now - loweredAt >= 30000)) {
      return {
        ...state, step: nextHigher, changedAt: now, overSince: null, underSince: null, usingGpu,
        trial: { score, gpu: usingGpu },
      };
    }
  }
  return sameSource && overSince === state.overSince && underSince === state.underSince
    ? state : { ...state, overSince, underSince, usingGpu };
}
