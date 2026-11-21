export type TimerReliability = "unavailable" | "unverified" | "reliable" | "unreliable";
export type MeasurementSource = "GPU-замер" | "sync-замер" | "приблизительно (CPU/интервал)";

export interface FrameMetrics {
  /** The clock timestamp of this frame and CPU time spent building and submitting it. */
  rendered(timeMs: number, cpuMs: number): void;
  gpuRecorded(timeMs: number, gpuMs: number): void;
  resetGpu(): void;
  resetCadence(): void;
}
