import { initialQuality, qualityPolicy, type QualityMetrics, type QualityPrediction, type QualityState, type QualityStep } from "./quality-policy";

const SETTLE_MS = 2500;

/** Keeps the rolling decision timers separate from the measurement adapters. */
export class AdaptiveQuality {
  private state: QualityState;
  private readyAt = 0;

  constructor(step: QualityStep, now: number) {
    this.state = initialQuality(step, now);
  }

  reset(step: QualityStep, now: number): void {
    this.state = initialQuality(step, now);
  }

  startWindow(now: number): void {
    this.clearDecisionTimers();
    this.readyAt = now + SETTLE_MS;
  }

  observe(
    metrics: QualityMetrics, now: number, prediction: QualityPrediction, apply: (step: QualityStep) => boolean,
  ): void {
    if (now < this.readyAt) return;
    if (metrics.frameP95 === null) {
      this.clearDecisionTimers();
      return;
    }
    const previous = this.state.step;
    const next = qualityPolicy(this.state, metrics, now, prediction);
    this.state = next.step === previous || apply(next.step) ? next : initialQuality(previous, now);
  }

  private clearDecisionTimers(): void {
    if (this.state.overSince !== null || this.state.underSince !== null) {
      this.state = { ...this.state, overSince: null, underSince: null };
    }
  }
}
