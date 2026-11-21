export function passBarWidth(timeMs: number | null, maxMs: number): number {
  if (timeMs === null || !Number.isFinite(timeMs) || timeMs <= 0 || !Number.isFinite(maxMs) || maxMs <= 0) return 0;
  return Math.min(timeMs / maxMs, 1) * 100;
}
