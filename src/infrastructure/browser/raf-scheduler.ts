import type { FrameCallback, FrameScheduler, PauseCallback } from "@app/ports/frame-scheduler";

export class RafScheduler implements FrameScheduler {
  private requestId: number | undefined;
  private onFrame: FrameCallback | undefined;
  private onPauseChange: PauseCallback | undefined;
  private period = 0;
  private nextFrame = NaN;
  private stride = 1;
  private refreshesSinceFrame = Infinity;

  constructor(private readonly observeRaf?: FrameCallback) {}

  setVsyncStride(k: number): void { this.stride = k; }

  setPotatoCap(enabled: boolean): void {
    this.period = enabled ? 1000 / 30 : 0;
    this.nextFrame = NaN;
  }

  start(onFrame: FrameCallback, onPauseChange: PauseCallback): void {
    this.stop();
    this.onFrame = onFrame;
    this.onPauseChange = onPauseChange;
    document.addEventListener("visibilitychange", this.syncVisibility);
    this.syncVisibility();
  }

  stop(): void {
    document.removeEventListener("visibilitychange", this.syncVisibility);
    this.cancelFrame();
    this.onFrame = undefined;
    this.onPauseChange = undefined;
    this.nextFrame = NaN;
    this.refreshesSinceFrame = Infinity;
  }

  private cancelFrame(): void {
    if (this.requestId === undefined) return;
    window.cancelAnimationFrame(this.requestId);
    this.requestId = undefined;
  }

  private readonly syncVisibility = (): void => {
    const paused = document.hidden;
    if (paused) {
      this.cancelFrame();
      this.nextFrame = NaN;
      this.refreshesSinceFrame = Infinity;
    } else if (this.requestId === undefined) {
      this.requestId = window.requestAnimationFrame(this.tick);
    }
    this.onPauseChange?.(paused);
  };

  private readonly tick: FrameRequestCallback = (time) => {
    // The document may already be hidden when its visibility event is queued.
    if (document.hidden) {
      this.requestId = undefined;
      return;
    }
    this.requestId = window.requestAnimationFrame(this.tick);
    this.observeRaf?.(time);
    if (this.period > 0) {
      if (time + 1 < this.nextFrame) return;
      const next = this.nextFrame + this.period;
      this.nextFrame = next > time ? next : time + this.period;
    } else if (++this.refreshesSinceFrame < this.stride) return;
    this.refreshesSinceFrame = 0;
    this.onFrame?.(time);
  };
}
