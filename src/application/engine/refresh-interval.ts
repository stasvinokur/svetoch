import type { PercentileWindow } from "./percentile-window";

export const DEFAULT_REFRESH_INTERVAL_MS = 1000 / 60;

const FASTER_RATES_HZ = [240, 165, 144, 120, 100, 90, 75] as const;
const PERIOD_TOLERANCE = 0.04;
const MIN_MATCHES = 12;
const MIN_SHARE = 0.25;

/** Short intervals need a cluster of direct observations. Missed refreshes can only lengthen the cadence. */
export function estimateRefreshInterval(intervals: PercentileWindow, previousMs: number): number {
  if (intervals.count < MIN_MATCHES) return previousMs;
  const required = Math.max(MIN_MATCHES, Math.ceil(intervals.count * MIN_SHARE));
  for (const hz of FASTER_RATES_HZ) {
    const period = 1000 / hz;
    if (period >= previousMs) break;
    const tolerance = period * PERIOD_TOLERANCE;
    if (intervals.countBetween(period - tolerance, period + tolerance) >= required) return period;
  }
  return previousMs;
}
