import type { RenderFrame } from "@app/dto/render-frame";
import { PercentileWindow } from "@app/engine/percentile-window";
import { QUALITY_STEPS, type QualityStep } from "@app/engine/quality-policy";
import type { SandboxScene } from "@app/game/sandbox-scene";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";

const WARMUP_MS = 3000;
const SAMPLE_CAPACITY = 65536;

export class BenchmarkRun {
  private readonly frameIntervals = new PercentileWindow(SAMPLE_CAPACITY);
  private readonly cpuTimes = new PercentileWindow(SAMPLE_CAPACITY);
  private elapsed = 0;
  private previousElapsed = 0;
  private previousTime = NaN;
  private frameMs = NaN;
  private initial!: QualityStep;
  private readonly changes: { atMs: number; preset: LightingPreset; step: QualityStep }[] = [];
  started = false;

  constructor(readonly seconds: number, private readonly scene: SandboxScene) {}

  start(step: QualityStep): void {
    this.initial = step;
    this.started = true;
  }

  get completed(): boolean { return this.elapsed >= this.seconds * 1000; }

  resetFrameTime(): void { this.previousTime = NaN; }

  /** Returns true at the first frame eligible for measurement. */
  buildFrame(frame: RenderFrame, time: number): boolean {
    this.previousElapsed = this.elapsed;
    this.frameMs = time - this.previousTime;
    if (this.started && this.frameMs > 0) this.elapsed += this.frameMs;
    this.previousTime = this.started ? time : NaN;
    this.scene.seekBenchmarkCamera(Math.min(this.elapsed, this.seconds * 1000));
    this.scene.buildFrame(frame, 1);
    return this.previousElapsed < WARMUP_MS && this.elapsed >= WARMUP_MS && !this.completed;
  }

  recordFrame(cpuMs: number): void {
    if (this.previousElapsed < WARMUP_MS || this.elapsed > this.seconds * 1000 || !(this.frameMs > 0)) return;
    this.frameIntervals.push(this.frameMs, this.elapsed);
    this.cpuTimes.push(cpuMs, this.elapsed);
  }

  recordChange(step: QualityStep): void {
    if (this.started) this.changes.push({ atMs: Math.round(this.elapsed), preset: QUALITY_STEPS[step], step });
  }

  summarize(refreshMs: number) {
    const source = "приблизительно (CPU/интервал)" as const;
    return {
      durationSeconds: this.seconds,
      warmupSeconds: WARMUP_MS / 1000,
      sampleCount: this.frameIntervals.count,
      refreshIntervalMs: { source, value: refreshMs },
      frameIntervalMs: {
        source,
        p50: this.frameIntervals.percentile(0.50),
        p95: this.frameIntervals.percentile(0.95),
        p99: this.frameIntervals.percentile(0.99),
      },
      longFrameShare: { source, value: this.frameIntervals.shareAbove(1.25 * refreshMs), thresholdMultiplier: 1.25 },
      cpuP95Ms: { source, value: this.cpuTimes.percentile(0.95) },
      initialPreset: QUALITY_STEPS[this.initial],
      changes: this.changes,
    };
  }
}
