import type { RenderFrame } from "@app/dto/render-frame";
import { PercentileWindow } from "@app/engine/percentile-window";
import { QUALITY_STEPS, type QualityStep } from "@app/engine/quality-policy";
import type { RefreshInterval } from "@app/engine/refresh-interval";
import type { RouteTourSegment } from "@app/game/route-tour";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";

const WARMUP_MS = 3000;
const SAMPLE_CAPACITY = 65536;
const LONG_FRAME_CAPACITY = 64;
const THREE_VSYNC_THRESHOLD = 2.5;
const LONG_FRAME_MULTIPLIER = 1.25;
const TARGET_60_FRAME_MS = 16.7;
const TARGET_60_JITTER_MS = 0.5;
const HALF_MICROSECOND_MS = 0.0005;
const CADENCE_SOURCE = "приблизительно (CPU/интервал)";

class BenchCadence {
  readonly intervals: PercentileWindow;
  private readonly cpu: PercentileWindow;
  measuredMs = 0;
  firstTime = Infinity;
  lastTime = -Infinity;

  constructor(capacity: number) {
    this.intervals = new PercentileWindow(capacity);
    this.cpu = new PercentileWindow(capacity);
  }

  record(intervalMs: number, cpuMs: number, time: number): void {
    this.measuredMs += intervalMs;
    this.intervals.push(intervalMs, time);
    this.cpu.push(cpuMs, time);
    this.firstTime = Math.min(this.firstTime, time);
    this.lastTime = time;
  }

  private timelyShare(threshold: number): number | null {
    // Subtracting quantized rAF timestamps can put an exact boundary just above the threshold.
    const late = this.intervals.shareAbove(threshold + HALF_MICROSECOND_MS);
    return late === null ? null : 1 - late;
  }

  summarize(period: number) {
    const intervals = this.intervals;
    const count = intervals.count;
    const upToOne = intervals.countBelow(period * 1.5);
    const upToTwo = intervals.countBelow(period * THREE_VSYNC_THRESHOLD);
    const upToThree = intervals.countBelow(period * 3.5);
    const withJitter = TARGET_60_FRAME_MS + TARGET_60_JITTER_MS;
    return {
      fps: this.measuredMs > 0 ? 1000 * count / this.measuredMs : null,
      frameIntervalMs: {
        source: CADENCE_SOURCE,
        p50: intervals.percentile(0.50), p95: intervals.percentile(0.95), p99: intervals.percentile(0.99),
      },
      onTimeFrameShareTarget60: {
        source: CADENCE_SOURCE,
        value: this.timelyShare(withJitter),
        targetFrameIntervalMs: TARGET_60_FRAME_MS,
        jitterToleranceMs: TARGET_60_JITTER_MS,
        thresholdMs: withJitter,
      },
      onTimeFrameShareTarget60Strict: {
        source: CADENCE_SOURCE,
        value: this.timelyShare(TARGET_60_FRAME_MS),
        targetFrameIntervalMs: TARGET_60_FRAME_MS,
        thresholdMs: TARGET_60_FRAME_MS,
      },
      vsyncs: count ? {
        "1": upToOne / count,
        "2": (upToTwo - upToOne) / count,
        "3": (upToThree - upToTwo) / count,
        "4+": (count - upToThree) / count,
      } : null,
      cpuP95Ms: { source: CADENCE_SOURCE, value: this.cpu.percentile(0.95) },
    };
  }
}

class LongFrames {
  private readonly zoneIndices = new Uint8Array(LONG_FRAME_CAPACITY);
  private readonly starts = new Float64Array(LONG_FRAME_CAPACITY);
  private readonly durations = new Float64Array(LONG_FRAME_CAPACITY);
  private count = 0;
  private shortest = 0;

  record(zoneIndex: number, atMs: number, durationMs: number): void {
    const full = this.count === LONG_FRAME_CAPACITY;
    if (full && durationMs <= this.durations[this.shortest]) return;
    const index = full ? this.shortest : this.count++;
    this.zoneIndices[index] = zoneIndex;
    this.starts[index] = atMs;
    this.durations[index] = durationMs;
    if (this.count === LONG_FRAME_CAPACITY) {
      // Prefer the earlier interval when several have the same duration.
      for (let i = 0; i < this.count; i++) {
        const shortest = this.shortest;
        if (this.durations[i] < this.durations[shortest] || (this.durations[i] === this.durations[shortest]
          && (this.zoneIndices[i] - this.zoneIndices[shortest] || this.starts[i] - this.starts[shortest]) > 0)) {
          this.shortest = i;
        }
      }
    }
  }

  summarize(period: number, zone: string, route?: readonly RouteTourSegment[]) {
    const threshold = period * THREE_VSYNC_THRESHOLD;
    const indices: number[] = [];
    for (let i = 0; i < this.count; i++) {
      if (this.durations[i] >= threshold) indices.push(i);
    }
    indices.sort((a, b) => this.zoneIndices[a] - this.zoneIndices[b] || this.starts[a] - this.starts[b]);
    return indices.map((i) => ({
      zone: route?.[this.zoneIndices[i]].zone.definition.id ?? zone,
      atMs: this.starts[i],
      durationMs: this.durations[i],
    }));
  }
}

export function benchmarkBuildId(version: string, build?: { commit: string; entry: string }): string {
  return build ? `${build.commit}:${build.entry}` : `dev:${version}`;
}

interface BenchmarkScene {
  seekBenchmarkCamera(elapsedMs: number): void;
  buildFrame(frame: RenderFrame, alpha: number): void;
}

export class BenchmarkRun {
  private readonly cadence = new BenchCadence(SAMPLE_CAPACITY);
  private readonly longFrames = new LongFrames();
  private readonly emitterCounts: PercentileWindow | null;
  private readonly zones;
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
  private initial!: QualityStep;
  private initialPacingK: number | null = 1;
  private pacingK: number | null = 1;
  private readonly changes: { atMs: number; preset: LightingPreset; step: QualityStep }[] = [];
  private readonly pacingChanges: { atMs: number; k: number | null }[] = [];
  started = false;

  constructor(readonly seconds: number, private scene: BenchmarkScene, trackEmitters = false,
              private readonly route?: readonly RouteTourSegment[]) {
    this.emitterCounts = trackEmitters ? new PercentileWindow(SAMPLE_CAPACITY) : null;
    this.zones = route?.map(({ seconds: zoneSeconds }) => {
      const capacity = Math.ceil(SAMPLE_CAPACITY * zoneSeconds / seconds) + 1;
      return {
        cadence: new BenchCadence(capacity), gpu: new PercentileWindow(capacity),
        emitters: new PercentileWindow(capacity), maxEmitters: 0, pacingK: null as number | null,
      };
    });
    this.segmentEndMs = (route?.[0]?.seconds ?? seconds) * 1000;
    this.warmupMs = Math.min(WARMUP_MS, (seconds - 1) * 1000);
  }

  start(step: QualityStep, pacingK: number | null = step === 4 ? null : 1): void {
    this.initial = step;
    this.initialPacingK = this.pacingK = pacingK;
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
    const zone = this.zones?.[this.zoneIndex];
    if (zone) {
      zone.emitters.push(emitters, this.elapsed);
      zone.maxEmitters = Math.max(zone.maxEmitters, emitters);
      zone.pacingK = this.pacingK;
    }
    if (this.previousElapsed >= this.seconds * 1000 || !(this.frameMs > 0)) return;
    this.longFrames.record(this.zoneIndex, this.previousElapsed - this.segmentStartMs, this.frameMs);
    if (this.previousElapsed < this.warmupMs) return;
    this.cadence.record(this.frameMs, cpuMs, this.previousTime);
    zone?.cadence.record(this.frameMs, cpuMs, this.previousTime);
  }

  /** Live GPU results arrive later, with the timestamp of the frame they measured. */
  readonly recordGpu = (time: number, gpuMs: number): void => {
    const zone = this.zones?.[this.zoneIndex];
    if (zone && time >= zone.cadence.firstTime && time <= zone.cadence.lastTime) zone.gpu.push(gpuMs, time);
  };

  recordChange(step: QualityStep): void {
    if (this.started) this.changes.push({ atMs: Math.round(this.elapsed), preset: QUALITY_STEPS[step], step });
  }

  recordPacingChange(k: number | null): void {
    if (!this.started || this.completed || k === this.pacingK) return;
    this.pacingK = k;
    this.pacingChanges.push({ atMs: Math.round(this.elapsed), k });
  }

  summarizeTour(zone: string, progress: number, refresh: RefreshInterval) {
    return {
      zone: this.route ? "route" : zone, progress,
      emitters: { p50: this.emitterCounts?.percentile(0.5) ?? null, max: this.maxEmitters },
      ...(zone === "zone2" || this.route ? { chargedCrystals: { max: this.maxChargedCrystals } } : {}),
      ...(this.route ? {
        zones: this.route.map(({ zone, fraction }, index) => {
          const stats = this.zones![index];
          return {
            id: zone.definition.id, fraction,
            emitters: { p50: stats.emitters.percentile(0.5), max: stats.maxEmitters },
            ...stats.cadence.summarize(refresh.value),
            gpuFrameMs: {
              source: stats.gpu.count ? "GPU-замер" : null,
              p50: stats.gpu.percentile(0.5), p95: stats.gpu.percentile(0.95),
            },
            pacingK: stats.pacingK,
          };
        }),
        loading: { count: this.zoneIndex, excludedMs: this.excludedLoadingMs },
      } : {}),
    };
  }

  summarize(refresh: RefreshInterval, zone = "sandbox") {
    const refreshSource = refresh.observed ? CADENCE_SOURCE : "приблизительно (предполагаемый период обновления)";
    const target60ThresholdMs = LONG_FRAME_MULTIPLIER * Math.max(refresh.value, TARGET_60_FRAME_MS);
    const { intervals, measuredMs } = this.cadence;
    return {
      durationSeconds: this.seconds,
      warmupSeconds: this.warmupMs / 1000,
      sampleCount: intervals.count,
      measuredSeconds: measuredMs / 1000,
      refreshIntervalMs: { source: CADENCE_SOURCE, ...refresh },
      ...this.cadence.summarize(refresh.value),
      longFrames: this.longFrames.summarize(refresh.value, zone, this.route),
      longFrameShare: {
        source: refreshSource,
        value: intervals.shareAbove(LONG_FRAME_MULTIPLIER * refresh.value),
        thresholdMultiplier: LONG_FRAME_MULTIPLIER,
      },
      longFrameShareTarget60: {
        source: refreshSource,
        value: intervals.shareAbove(target60ThresholdMs),
        thresholdMultiplier: LONG_FRAME_MULTIPLIER,
        targetFrameIntervalMs: TARGET_60_FRAME_MS,
        thresholdMs: target60ThresholdMs,
      },
      initialPreset: QUALITY_STEPS[this.initial],
      changes: this.changes,
      initialPacingK: this.initialPacingK,
      pacingK: this.pacingK,
      pacingChanges: this.pacingChanges,
    };
  }
}
