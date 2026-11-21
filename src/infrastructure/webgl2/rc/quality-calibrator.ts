import type { RenderFrame } from "@app/dto/render-frame";
import { choosePreset, GPU_BUDGET_MS, predictedFrame, type CalibrationSample } from "@app/engine/quality-calibration";
import type { Clock } from "@app/ports/clock";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";
import type { RadianceRenderer } from "../radiance-renderer";

const BUDGET_MS = 500;
const REPETITIONS = 2;

export class QualityCalibrator {
  private sample: CalibrationSample | null = null;

  constructor(
    private readonly renderer: RadianceRenderer,
    private readonly clock: Clock,
    private readonly pixels: (preset: LightingPreset) => number,
    private readonly configure: (preset: LightingPreset) => boolean,
  ) {}

  get lastSample(): CalibrationSample | null { return this.sample; }

  run(frame: RenderFrame, initial: LightingPreset, initialPixels: number, select: boolean): LightingPreset | null {
    this.sample = null;
    const deadline = this.clock.now() + BUDGET_MS;
    this.renderer.render(frame);
    if (!select) {
      const frameMs = this.renderer.measureBatch(frame, false, REPETITIONS);
      this.sample = { preset: initial, rcMs: null, frameMs, pixels: initialPixels };
      if (this.clock.now() < deadline) this.renderer.validateTimers(frame, REPETITIONS, frameMs);
      return null;
    }

    const rcMs = this.renderer.measureBatch(frame, true, REPETITIONS);
    if (this.clock.now() + rcMs * 4 >= deadline) {
      return rcMs > GPU_BUDGET_MS && this.configure("potato") ? "potato" : null;
    }
    const frameMs = this.renderer.measureBatch(frame, false, REPETITIONS);
    const first = { preset: initial, rcMs, frameMs, pixels: initialPixels };
    this.sample = first;
    if (this.clock.now() + frameMs * 3 < deadline) {
      this.renderer.validateTimers(frame, REPETITIONS, frameMs);
    }
    const samples: CalibrationSample[] = [first];
    const candidate = choosePreset(samples, this.pixels);
    const trialMs = predictedFrame(first, candidate, this.pixels(candidate));
    if (candidate !== initial && this.clock.now() + Math.max(50, trialMs * 8, frameMs * 4) < deadline
        && this.configure(candidate)) {
      this.renderer.render(frame);
      const trialFrame = this.renderer.measureBatch(frame, false, REPETITIONS);
      const trialRc = this.clock.now() + trialFrame * 3 < deadline
        ? this.renderer.measureBatch(frame, true, REPETITIONS) : null;
      const trial = { preset: candidate, frameMs: trialFrame, rcMs: trialRc, pixels: this.pixels(candidate) };
      this.sample = trial;
      samples.push(trial);
    }

    const chosen = choosePreset(samples, this.pixels);
    if (this.configure(chosen)) return chosen;
    if (this.configure(initial)) return initial;
    return null;
  }
}
