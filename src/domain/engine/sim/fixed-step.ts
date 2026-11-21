export const FIXED_STEP_SECONDS = 1 / 60;
export const MAX_FRAME_SECONDS = 0.25;
const MAX_STEPS = 5;

export class FixedStep {
  private accumulator = 0;
  timeScale = 1;

  get alpha(): number {
    return this.accumulator;
  }

  advance(dt: number): number {
    if (dt > 0 && this.timeScale > 0 && Number.isFinite(this.timeScale)) {
      // Store the remainder in units of one simulation step.
      this.accumulator += Math.min(dt, MAX_FRAME_SECONDS) * this.timeScale / FIXED_STEP_SECONDS;
    }

    const steps = Math.min(Math.floor(this.accumulator), MAX_STEPS);
    this.accumulator = steps === MAX_STEPS ? 0 : this.accumulator - steps;
    return steps;
  }

  reset(): void {
    this.accumulator = 0;
  }
}
