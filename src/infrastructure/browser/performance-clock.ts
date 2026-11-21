import type { Clock } from "@app/ports/clock";

export class PerformanceClock implements Clock {
  now(): number {
    return performance.now();
  }
}
