import type { RenderFrame } from "@app/dto/render-frame";
import type { RadianceRenderer } from "../radiance-renderer";

const REPEATS = 5;
const WARMUP_MS = 1000;

interface RenderLoop {
  start(): void;
  stop(): void;
}

export class SyncBenchmark {
  private readonly rcSamples = new Float64Array(REPEATS);
  private readonly frameSamples = new Float64Array(REPEATS);
  private batch = 0;
  private timer = 0;
  private active = false;
  private finished = false;

  constructor(
    private readonly renderer: RadianceRenderer,
    private readonly frame: RenderFrame,
    private readonly loop: RenderLoop,
    private readonly repetitions: number,
    private readonly showResult: (result: string) => void,
  ) {
    document.addEventListener("visibilitychange", this.warmup);
  }

  get complete(): boolean { return this.finished; }

  setAvailable(active: boolean): void {
    this.active = active;
    this.warmup();
  }

  restart(): void {
    this.finished = false;
    this.warmup();
  }

  private readonly warmup = (): void => {
    window.clearTimeout(this.timer);
    this.loop.start();
    if (!this.active || this.finished || document.hidden) return;
    this.batch = 0;
    this.showResult("Sync · прогрев");
    this.timer = window.setTimeout(this.measure, WARMUP_MS);
  };

  private readonly measure = (): void => {
    if (!this.active || document.hidden) return;
    this.loop.stop();
    const rcOnly = this.batch % 2 === 0;
    const samples = rcOnly ? this.rcSamples : this.frameSamples;
    try {
      samples[Math.floor(this.batch / 2)] = this.renderer.measureBatch(this.frame, rcOnly, this.repetitions);
    } catch (error) {
      this.finished = true;
      this.showResult(error instanceof Error ? error.message : String(error));
      this.loop.start();
      return;
    }

    this.batch++;
    if (this.batch < REPEATS * 2) {
      this.timer = window.setTimeout(this.measure, 0);
      return;
    }
    this.finished = true;
    const median = Math.floor(REPEATS / 2);
    const rc = this.rcSamples.sort()[median].toFixed(2);
    const full = this.frameSamples.sort()[median].toFixed(2);
    const report = `sync P3–P8=${rc} мс · кадр=${full} мс · источники=${this.frame.emitterCount} · K=${this.repetitions} · sync-замер`;
    this.showResult(report);
    console.info(report);
    this.loop.start();
  };
}
