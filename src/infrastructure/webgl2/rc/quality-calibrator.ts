import type { RenderFrame } from "@app/dto/render-frame";
import {
  CALIBRATION_PRESETS, choosePreset, estimatePresetFrame, GPU_BUDGET_MS,
  type CalibrationSample, type CalibrationSamples,
} from "@app/engine/quality-calibration";
import type { Clock } from "@app/ports/clock";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { RadianceRenderer } from "../radiance-renderer";

const BUDGET_MS = 500;
const PROBE_LIMIT_MS = 2 * GPU_BUDGET_MS;
const REPETITIONS = 2;

interface CalibrationResult {
  readonly preset: LightingPreset | null;
  readonly samples: CalibrationSamples;
}

export class QualityCalibrator {
  constructor(
    private readonly renderer: Pick<RadianceRenderer, "render" | "measureBatch" | "validateTimers">,
    private readonly clock: Clock,
    private readonly pixels: (preset: LightingPreset) => number,
    private readonly configure: (preset: LightingPreset) => boolean,
  ) {}

  run(frame: RenderFrame, initial: LightingPreset, initialPixels: number, select: boolean): CalibrationResult {
    const deadline = this.clock.now() + BUDGET_MS;
    const samples: Partial<Record<LightingPreset, CalibrationSample>> = {};
    const first = this.measure(frame, initial, initialPixels, deadline, 0, select);
    if (first) samples[initial] = first;

    let active = initial;
    let selected: LightingPreset | null = null;
    if (select) {
      const lookingHigher = first !== null && first.frameMs <= GPU_BUDGET_MS;
      const direction = lookingHigher ? -1 : 1;
      // Climb one tier at a time. A slow Medium rules out even measuring High.
      try {
        for (let i = CALIBRATION_PRESETS.indexOf(initial) + direction;
          i >= 0 && i < CALIBRATION_PRESETS.length; i += direction) {
          const preset = CALIBRATION_PRESETS[i];
          const pixels = this.pixels(preset);
          const estimate = estimatePresetFrame(samples, preset, pixels);
          const forecast = Number.isFinite(estimate) ? estimate : 0;
          if (lookingHigher && forecast > PROBE_LIMIT_MS) break;
          // Budget for configuring, warming up, and taking the additional samples.
          if (this.clock.now() + Math.max(50, forecast * 8) >= deadline || !this.configure(preset)) {
            if (lookingHigher) break;
            continue;
          }
          active = preset;
          const sample = this.measure(frame, preset, pixels, deadline, forecast, true);
          if (!sample) {
            if (lookingHigher) break;
            continue;
          }
          samples[preset] = sample;
          const fits = sample.frameMs <= GPU_BUDGET_MS;
          if (fits !== lookingHigher) break;
        }
      } finally {
        const chosen = choosePreset(samples);
        if (active === chosen || this.configure(chosen)) {
          active = chosen;
          if (samples[chosen]) selected = chosen;
        }
      }
    }

    const sample = samples[active];
    if (sample && this.clock.now() + sample.frameMs * (REPETITIONS + 1) < deadline) {
      this.renderer.validateTimers(frame, REPETITIONS, sample.frameMs);
    }
    return { preset: selected, samples };
  }

  private measure(
    frame: RenderFrame, preset: LightingPreset, pixels: number, deadline: number, forecast: number, measureRc: boolean,
  ): CalibrationSample | null {
    if (this.clock.now() + forecast >= deadline) return null;
    this.renderer.render(frame);
    if (this.clock.now() + forecast * (REPETITIONS + 1) >= deadline) return null;
    let frameMs = this.renderer.measureBatch(frame, false, REPETITIONS);
    if (!(frameMs > 0 && Number.isFinite(frameMs))
        && this.clock.now() + forecast * (2 * REPETITIONS + 1) < deadline) {
      frameMs = this.renderer.measureBatch(frame, false, 2 * REPETITIONS);
    }
    if (!(frameMs > 0) || !Number.isFinite(frameMs)) return null;
    const rc = measureRc && this.clock.now() + frameMs * (REPETITIONS + 1) < deadline
      ? this.renderer.measureBatch(frame, true, REPETITIONS) : null;
    const rcMs = rc !== null && rc > 0 && Number.isFinite(rc) ? rc : null;
    return { preset, rcMs, frameMs, pixels };
  }
}
