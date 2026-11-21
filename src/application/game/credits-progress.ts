export type CreditsPhase = "waiting" | "rolling" | "thanks";

export class CreditsProgress {
  phase: CreditsPhase = "waiting";
  elapsed = 0;

  constructor(readonly duration: number) {}

  step(dt: number, atCliff: boolean): void {
    if (this.phase === "waiting") {
      if (atCliff) this.phase = "rolling";
      return;
    }
    if (this.phase === "rolling") {
      this.elapsed = Math.min(this.duration, this.elapsed + dt);
      if (this.elapsed >= this.duration) this.skip();
    }
  }

  skip(): void {
    if (this.phase === "rolling") this.phase = "thanks";
  }

  reset(): void {
    this.phase = "waiting";
    this.elapsed = 0;
  }
}
