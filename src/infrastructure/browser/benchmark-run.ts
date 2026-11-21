import type { RenderFrame } from "@app/dto/render-frame";
import { PercentileWindow } from "@app/engine/percentile-window";
import { QUALITY_STEPS, type QualityStep } from "@app/engine/quality-policy";
import type { RefreshInterval } from "@app/engine/refresh-interval";
import type { RouteTourSegment } from "@app/game/route-tour";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";

const WARMUP_MS = 3000;
const SAMPLE_CAPACITY = 65536;
const LONG_FRAME_MULTIPLIER = 1.25;
const TARGET_60_FRAME_MS = 16.7;
const TARGET_60_JITTER_MS = 0.5;

export function benchmarkBuildId(version: string, build?: { commit: string; entry: string }): string {
  return build ? `${build.commit}:${build.entry}` : `dev:${version}`;
}

interface BenchmarkScene {
  seekBenchmarkCamera(elapsedMs: number): void;
  buildFrame(frame: RenderFrame, alpha: number): void;
}

export class BenchmarkRun {
  private readonly frameIntervals = new PercentileWindow(SAMPLE_CAPACITY);
  private readonly cpuTimes = new PercentileWindow(SAMPLE_CAPACITY);
  private readonly emitterCounts: PercentileWindow | null;
  private readonly zoneEmitters?: { samples: PercentileWindow; max: number }[];
  private zoneIndex = 0;
  private segmentStartMs = 0;
  private segmentEndMs: number;
  private loadingSince = NaN;
  private excludedLoadingMs = 0;
  private readonly warmupMs: number;
  private maxChargedCrystals = 0;
  private maxEmitters = 0;
  private elapsed = 0;
  private previousElapsed = 0;
  private previousTime = NaN;
  private frameMs = NaN;
  private measuredMs = 0;
  private initial!: QualityStep;
  private readonly changes: { atMs: number; preset: LightingPreset; step: QualityStep }[] = [];
  started = false;

  constructor(readonly seconds: number, private scene: BenchmarkScene, trackEmitters = false,
              private readonly route?: readonly RouteTourSegment[]) {
    this.emitterCounts = trackEmitters ? new PercentileWindow(SAMPLE_CAPACITY) : null;
    this.zoneEmitters = route?.map(() => ({ samples: new PercentileWindow(SAMPLE_CAPACITY), max: 0 }));
    this.segmentEndMs = (route?.[0]?.seconds ?? seconds) * 1000;
    this.warmupMs = Math.min(WARMUP_MS, (seconds - 1) * 1000);
  }

  start(step: QualityStep): void {
    this.initial = step;
    this.started = true;
  }

  get completed(): boolean { return this.elapsed >= this.seconds * 1000; }

  get nextSegment(): RouteTourSegment | undefined {
    if (this.elapsed >= this.segmentEndMs) return this.route?.[this.zoneIndex + 1];
  }

  switchZone(scene: BenchmarkScene): void {
    const next = this.nextSegment;
    if (!next) return;
    this.loadingSince = this.previousTime;
    this.resetFrameTime();
    this.scene = scene;
    this.zoneIndex++;
    this.segmentStartMs = this.segmentEndMs;
    this.segmentEndMs = this.zoneIndex === this.route!.length - 1 ? this.seconds * 1000
      : this.segmentStartMs + next.seconds * 1000;
  }

  resetFrameTime(): void { this.previousTime = NaN; }

  /** Returns true at the first frame eligible for measurement. */
  buildFrame(frame: RenderFrame, time: number): boolean {
    this.previousElapsed = this.elapsed;
    this.frameMs = time - this.previousTime;
    if (this.started && this.frameMs > 0) {
      this.elapsed += this.frameMs;
      if (this.route && this.zoneIndex < this.route.length - 1) {
        this.elapsed = Math.min(this.elapsed, this.segmentEndMs);
      }
    }
    if (Number.isFinite(this.loadingSince)) {
      this.excludedLoadingMs += time - this.loadingSince;
      this.loadingSince = NaN;
    }
    this.previousTime = this.started ? time : NaN;
    this.scene.seekBenchmarkCamera(Math.min(this.elapsed, this.segmentEndMs) - this.segmentStartMs);
    this.scene.buildFrame(frame, 1);
    return this.previousElapsed < this.warmupMs && this.elapsed >= this.warmupMs && !this.completed;
  }

  recordFrame(cpuMs: number, emitters: number, chargedCrystals = 0): void {
    if (!this.started) return;
    this.maxChargedCrystals = Math.max(this.maxChargedCrystals, chargedCrystals);
    if (this.emitterCounts) {
      this.emitterCounts.push(emitters, this.elapsed);
      this.maxEmitters = Math.max(this.maxEmitters, emitters);
    }
    const zone = this.zoneEmitters?.[this.zoneIndex];
    if (zone) {
      zone.samples.push(emitters, this.elapsed);
      zone.max = Math.max(zone.max, emitters);
    }
    if (this.previousElapsed < this.warmupMs || this.previousElapsed >= this.seconds * 1000 || !(this.frameMs > 0)) return;
    this.measuredMs += this.frameMs;
    this.frameIntervals.push(this.frameMs, this.elapsed);
    this.cpuTimes.push(cpuMs, this.elapsed);
  }

  recordChange(step: QualityStep): void {
    if (this.started) this.changes.push({ atMs: Math.round(this.elapsed), preset: QUALITY_STEPS[step], step });
  }

  summarizeTour(zone: string, progress: number) {
    return {
      zone: this.route ? "route" : zone, progress,
      emitters: { p50: this.emitterCounts?.percentile(0.5) ?? null, max: this.maxEmitters },
      ...(zone === "zone2" || this.route ? { chargedCrystals: { max: this.maxChargedCrystals } } : {}),
      ...(this.route ? {
        zones: this.route.map(({ zone, fraction }, index) => ({
          id: zone.definition.id, fraction,
          emitters: { p50: this.zoneEmitters![index].samples.percentile(0.5), max: this.zoneEmitters![index].max },
        })),
        loading: { count: this.zoneIndex, excludedMs: this.excludedLoadingMs },
      } : {}),
    };
  }

  summarize(refresh: RefreshInterval) {
    const source = "приблизительно (CPU/интервал)" as const;
    const refreshSource = refresh.observed ? source : "приблизительно (предполагаемый период обновления)";
    const target60ThresholdMs = LONG_FRAME_MULTIPLIER * Math.max(refresh.value, TARGET_60_FRAME_MS);
    const onTimeThresholdMs = TARGET_60_FRAME_MS + TARGET_60_JITTER_MS;
    const lateShare = this.frameIntervals.shareAbove(onTimeThresholdMs);
    return {
      durationSeconds: this.seconds,
      warmupSeconds: this.warmupMs / 1000,
      sampleCount: this.frameIntervals.count,
      measuredSeconds: this.measuredMs / 1000,
      fps: this.measuredMs > 0 ? 1000 * this.frameIntervals.count / this.measuredMs : null,
      refreshIntervalMs: { source, ...refresh },
      frameIntervalMs: {
        source,
        p50: this.frameIntervals.percentile(0.50),
        p95: this.frameIntervals.percentile(0.95),
        p99: this.frameIntervals.percentile(0.99),
      },
      longFrameShare: {
        source: refreshSource,
        value: this.frameIntervals.shareAbove(LONG_FRAME_MULTIPLIER * refresh.value),
        thresholdMultiplier: LONG_FRAME_MULTIPLIER,
      },
      longFrameShareTarget60: {
        source: refreshSource,
        value: this.frameIntervals.shareAbove(target60ThresholdMs),
        thresholdMultiplier: LONG_FRAME_MULTIPLIER,
        targetFrameIntervalMs: TARGET_60_FRAME_MS,
        thresholdMs: target60ThresholdMs,
      },
      onTimeFrameShareTarget60: {
        source,
        value: lateShare === null ? null : 1 - lateShare,
        targetFrameIntervalMs: TARGET_60_FRAME_MS,
        jitterToleranceMs: TARGET_60_JITTER_MS,
        thresholdMs: onTimeThresholdMs,
      },
      cpuP95Ms: { source, value: this.cpuTimes.percentile(0.95) },
      initialPreset: QUALITY_STEPS[this.initial],
      changes: this.changes,
    };
  }
}
