import { FIXED_STEP_SECONDS, FixedStep } from "@domain/engine/sim/fixed-step";
import type { RenderFrame } from "../dto/render-frame";
import type { FrameScheduler } from "../ports/frame-scheduler";
import type { Renderer } from "../ports/renderer";

export class FrameOrchestrator {
  private previousTimeMs: number | undefined;
  private paused = false;
  private running = false;

  constructor(
    private readonly scheduler: FrameScheduler,
    private readonly fixedStep: FixedStep,
    private readonly renderer: Renderer,
    private readonly frame: RenderFrame,
    private readonly simulate: (stepSeconds: number) => void,
    private readonly buildFrame: (frame: RenderFrame, alpha: number) => void,
    private readonly onRendered?: () => void,
  ) {}

  start(): void {
    if (this.running) return;
    this.running = true;
    this.scheduler.start(this.onFrame, this.onPauseChange);
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.scheduler.stop();
    this.onPauseChange(false);
  }

  private readonly onPauseChange = (paused: boolean): void => {
    this.paused = paused;
    this.previousTimeMs = undefined;
    this.fixedStep.reset();
  };

  private readonly onFrame = (timeMs: number): void => {
    if (!this.running || this.paused) return;

    const dt = (timeMs - (this.previousTimeMs ?? timeMs)) / 1000;
    this.previousTimeMs = timeMs;
    const steps = this.fixedStep.advance(dt);
    for (let step = 0; step < steps; step++) {
      this.simulate(FIXED_STEP_SECONDS);
    }

    this.frame.clear();
    this.buildFrame(this.frame, this.fixedStep.alpha);
    this.renderer.render(this.frame);
    this.onRendered?.();
  };
}
