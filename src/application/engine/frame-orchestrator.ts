import { FIXED_STEP_SECONDS, FixedStep } from "@domain/engine/sim/fixed-step";
import type { RenderFrame } from "../dto/render-frame";
import type { Clock } from "../ports/clock";
import type { FrameMetrics } from "../ports/frame-metrics";
import type { FrameScheduler } from "../ports/frame-scheduler";
import type { Renderer } from "../ports/renderer";

export class FrameOrchestrator {
  private previousTimeMs: number | undefined;
  private paused = false;
  private simulationPaused = false;
  private running = false;

  constructor(
    private readonly scheduler: FrameScheduler,
    private readonly fixedStep: FixedStep,
    private readonly renderer: Renderer,
    private frame: RenderFrame,
    private readonly simulate: (stepSeconds: number) => void,
    private readonly buildFrame: (frame: RenderFrame, alpha: number, timeMs: number) => void,
    private readonly onRendered?: () => void,
    private readonly timing?: { clock: Clock; metrics: FrameMetrics },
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

  setFrame(frame: RenderFrame): void {
    this.frame = frame;
    this.previousTimeMs = undefined;
    this.fixedStep.reset();
  }

  get isSimulationPaused(): boolean { return this.simulationPaused || this.paused; }

  setSimulationPaused(paused: boolean): void {
    if (this.simulationPaused === paused) return;
    this.simulationPaused = paused;
    this.previousTimeMs = undefined;
  }

  private readonly onPauseChange = (paused: boolean): void => {
    this.paused = paused;
    this.previousTimeMs = undefined;
    this.fixedStep.reset();
    this.timing?.metrics.resetCadence();
  };

  private readonly onFrame = (timeMs: number): void => {
    if (!this.running || this.paused) return;

    const cpuStart = this.timing?.clock.now() ?? timeMs;
    const dt = (timeMs - (this.previousTimeMs ?? timeMs)) / 1000;
    this.previousTimeMs = timeMs;
    const steps = this.simulationPaused ? 0 : this.fixedStep.advance(dt);
    for (let step = 0; step < steps; step++) {
      this.simulate(FIXED_STEP_SECONDS);
    }

    this.frame.clear();
    this.buildFrame(this.frame, this.fixedStep.alpha, timeMs);
    this.renderer.render(this.frame, timeMs);
    if (this.timing) this.timing.metrics.rendered(timeMs, this.timing.clock.now() - cpuStart);
    this.onRendered?.();
  };
}
