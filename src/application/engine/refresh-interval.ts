import type { PercentileWindow } from "./percentile-window";

export interface RefreshInterval {
  readonly value: number;
  readonly observed: boolean;
}

export const DEFAULT_REFRESH_INTERVAL: RefreshInterval = { value: 1000 / 60, observed: false };

const STANDARD_RATES_HZ = [240, 165, 144, 120, 100, 90, 75, 60] as const;
const PERIOD_TOLERANCE = 0.04;
const MIN_MATCHES = 12;
const MIN_SHARE = 0.25;
const SLOWER_MIN_SHARE = 0.9;
const SLOWER_EVIDENCE_MS = 1000;

const PERIODS = STANDARD_RATES_HZ.map((hz, index) => {
  const period = 1000 / hz;
  const tolerance = period * PERIOD_TOLERANCE;
  let min = period - tolerance;
  let max = period + tolerance;
  let fasterAliases = 0;
  const skipped: { min: number; max: number }[] = [];
  for (let i = 0; i < index; i++) {
    const faster = 1000 / STANDARD_RATES_HZ[i];
    const multiple = Math.round(period / faster);
    const alias = multiple * faster;
    if (multiple < 2 || Math.abs(alias - period) > 2 * tolerance) continue;
    fasterAliases |= 1 << i;
    // Reject samples closer to a skipped-refresh interval (e.g. 2 × 144 Hz vs 75 Hz).
    if (alias < period) min = Math.max(min, (period + alias) / 2);
    if (alias > period) max = Math.min(max, (period + alias) / 2);
    // One more missed refresh distinguishes a faster cadence from multiples of this period.
    const nextAlias = alias + faster;
    const jitter = nextAlias * PERIOD_TOLERANCE;
    skipped.push({ min: nextAlias - jitter, max: nextAlias + jitter });
  }
  return { period, min, max, fasterAliases, skipped };
});

/** Prefer direct observations and keep the confirmed period through dropped frames. */
export function estimateRefreshInterval(intervals: PercentileWindow, previous: RefreshInterval): RefreshInterval {
  if (intervals.count < MIN_MATCHES) return previous;
  const required = Math.max(MIN_MATCHES, Math.ceil(intervals.count * MIN_SHARE));
  let seen = 0;
  for (let i = 0; i < PERIODS.length; i++) {
    const { period, min, max, fasterAliases, skipped } = PERIODS[i];
    const matches = intervals.countBetween(min, max);
    if (matches < MIN_MATCHES) continue;
    if (period === previous.value && previous.observed) return previous;
    // Slower displays must look like a new, stable cadence rather than a few missed rAFs.
    const slower = period > previous.value;
    const enough = slower
      ? matches >= Math.ceil(intervals.count * SLOWER_MIN_SHARE) && matches * period >= SLOWER_EVIDENCE_MS
      : matches >= required;
    if (enough && (seen & fasterAliases) === 0
        && !skipped.some((range) => intervals.countBetween(range.min, range.max) >= required)) {
      return { value: period, observed: true };
    }
    seen |= 1 << i;
  }
  return previous;
}
