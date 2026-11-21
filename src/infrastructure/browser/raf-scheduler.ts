import type { Clock } from "@app/ports/clock";
import type { FrameCallback, FrameScheduler, PauseCallback } from "@app/ports/frame-scheduler";

export class RafScheduler implements FrameScheduler {
  private requestId: number | undefined;
  private onFrame: FrameCallback | undefined;
  private onPauseChange: PauseCallback | undefined;

  constructor(private readonly clock: Clock) {}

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
    } else if (this.requestId === undefined) {
      this.requestId = window.requestAnimationFrame(this.tick);
    }
    this.onPauseChange?.(paused);
  };

  private readonly tick = (): void => {
    // The document may already be hidden when its visibility event is queued.
    if (document.hidden) {
      this.requestId = undefined;
      return;
    }
    this.requestId = window.requestAnimationFrame(this.tick);
    this.onFrame?.(this.clock.now());
  };
}
