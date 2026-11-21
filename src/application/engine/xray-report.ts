import type { PassMetrics } from "../dto/pass-metrics";
import type { RendererDebug } from "../ports/renderer-debug";
import type { MeasurementSource } from "../ports/frame-metrics";

export const CADENCE_SOURCE = "приблизительно (CPU/интервал)" satisfies MeasurementSource;

export interface XRayReport {
  readonly version: string;
  readonly browser: string;
  readonly renderer: string;
  readonly preset: RendererDebug["lightingPreset"];
  readonly format: RendererDebug["format"];
  readonly canvas: { readonly width: number; readonly height: number };
  readonly timings: PassMetrics;
  readonly debug?: {
    readonly bounce: boolean;
    readonly amortize: boolean;
    readonly lights100: { readonly enabled: boolean; readonly beforeMs: number | null; readonly afterMs: number | null };
    readonly probeReadback?: { readonly everyFrames: number; readonly asynchronous: true };
  };
  readonly frameP95: number | null;
}

export function formatXRayReport({ frameP95, ...report }: XRayReport): string {
  return JSON.stringify({ ...report, frameP95: { ms: frameP95, source: CADENCE_SOURCE } });
}
