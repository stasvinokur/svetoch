export type CreditsPhase = "waiting" | "rolling" | "thanks";

const SCROLL_IDLE_SECONDS = 2;

export class CreditsProgress {
  phase: CreditsPhase = "waiting";
  private idleSeconds = 0;
  private fractionalPixels = 0;
  private fittingSeconds = 0;

  constructor(private readonly duration: number) {}

  step(_dt: number, atCliff: boolean): void {
    if (this.phase === "waiting" && atCliff) this.phase = "rolling";
  }

  pauseScroll(): void {
    this.idleSeconds = SCROLL_IDLE_SECONDS;
    this.fractionalPixels = 0;
  }

  /** Scrollable text finishes at the measured end. Fitting text uses active display time. */
  scroll(dt: number, top: number, end: number, reading: boolean, auto: boolean): number {
    if (this.phase !== "rolling") return top;
    if (reading) {
      this.pauseScroll();
      return top;
    }
    if (this.idleSeconds > 0) {
      const paused = Math.min(this.idleSeconds, dt);
      this.idleSeconds -= paused;
      dt -= paused;
      if (dt <= 0) return top;
    }
    // A zero range can also be the first frame before layout. Give the text its full reading time.
    if (end <= 1) {
      if (auto) {
        this.fittingSeconds += dt;
        if (this.fittingSeconds >= this.duration) this.phase = "thanks";
      }
      return top;
    }
    this.fittingSeconds = 0;
    // Browsers can report a fractional scrollTop against integer scrollHeight/clientHeight.
    if (top > 0 && end - top <= 1) {
      this.phase = "thanks";
      return top;
    }
    if (!auto) return top;

    const distance = this.fractionalPixels + dt * end / this.duration;
    const pixels = Math.floor(distance);
    this.fractionalPixels = distance - pixels;
    return Math.min(end, top + pixels);
  }

  skip(): void {
    if (this.phase === "rolling") this.phase = "thanks";
  }

  reset(): void {
    this.phase = "waiting";
    this.idleSeconds = 0;
    this.fractionalPixels = 0;
    this.fittingSeconds = 0;
  }
}
