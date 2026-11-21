import type { MeasurementSource } from "../ports/frame-metrics";

export interface PassMetrics {
  readonly source: MeasurementSource | null;
  readonly passesMs: Readonly<Record<string, number | null>>;
}
