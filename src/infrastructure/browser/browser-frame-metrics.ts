import { PercentileWindow } from "@app/engine/percentile-window";
import type { QualityMetrics } from "@app/engine/quality-policy";
import { DEFAULT_REFRESH_INTERVAL, estimateRefreshInterval, type RefreshInterval } from "@app/engine/refresh-interval";
import type { FrameMetrics } from "@app/ports/frame-metrics";

export class BrowserFrameMetrics implements FrameMetrics {
  private readonly frames = new PercentileWindow(2048, 2000);
  private readonly cpu = new PercentileWindow(2048, 2000);
  private readonly gpu = new PercentileWindow(2048, 2000);
  private readonly raf = new PercentileWindow(2048, 2000);
  private lastFrame = NaN;
  private lastRaf = NaN;
  private refresh = DEFAULT_REFRESH_INTERVAL;
  cpuMs = 0;

  constructor(private readonly onGpuSample?: (time: number, gpuMs: number) => void) {}

  readonly observeRaf = (time: number): void => {
    if (time > this.lastRaf) this.raf.push(time - this.lastRaf, time);
    this.lastRaf = time;
  };

  rendered(time: number, cpuMs: number): void {
    const intervalMs = time - this.lastFrame;
    if (intervalMs > 0) this.frames.push(intervalMs, time);
    this.lastFrame = time;
    this.cpuMs = cpuMs;
    this.cpu.push(cpuMs, time);
  }

  gpuRecorded(time: number, gpuMs: number): void {
    if (!Number.isFinite(gpuMs) || gpuMs <= 0) return;
    this.gpu.push(gpuMs, time);
    this.onGpuSample?.(time, gpuMs);
  }

  resetGpu(): void { this.gpu.clear(); }

  resetCadence(): void {
    this.resetFrameCadence();
    this.lastRaf = NaN;
    this.gpu.clear();
    this.raf.clear();
  }

  resetFrameCadence(): void {
    this.lastFrame = NaN;
    this.frames.clear();
    this.cpu.clear();
  }

  snapshot(time: number, useGpu: boolean, pacingK = 1): QualityMetrics & {
    frameP50: number | null; frameP99: number | null; refreshInterval: RefreshInterval;
  } {
    this.frames.expire(time);
    this.cpu.expire(time);
    this.gpu.expire(time);
    this.raf.expire(time);
    this.refresh = estimateRefreshInterval(this.raf, this.refresh);
    return {
      gpuP95: useGpu && this.gpu.count >= 3 ? this.gpu.percentile(0.95) : null,
      frameP50: this.frames.percentile(0.50),
      frameP95: this.frames.percentile(0.95),
      frameP99: this.frames.percentile(0.99),
      cpuP95: this.cpu.percentile(0.95),
      rafP05: this.raf.count >= 5 ? this.raf.percentile(0.05) : null,
      rafP95: this.raf.percentile(0.95),
      rafP99: this.raf.percentile(0.99),
      refreshMs: this.refresh.value,
      pacingK,
      refreshInterval: this.refresh,
    };
  }
}
