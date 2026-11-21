import { MAX_SCRIPT_TIMERS, MIN_SCRIPT_TIMER_SECONDS } from "@domain/engine/scripting/script-limits";

export type TimerSpec = readonly [id: number, seconds: number, repeat: boolean];

type Timer = {
  readonly spec: TimerSpec;
  handle?: ReturnType<typeof setTimeout>;
  runId?: number;
};

const MAX_DELAY_MS = 2_147_483_647;

export function validateTimers(value: unknown): TimerSpec[] {
  if (!Array.isArray(value) || value.length > MAX_SCRIPT_TIMERS) throw new Error("Неверный список таймеров");
  const ids = new Set<number>();
  return value.map((entry: unknown) => {
    if (!Array.isArray(entry) || entry.length !== 3) throw new Error("Неверный таймер");
    const [id, seconds, repeat] = entry;
    if (!Number.isSafeInteger(id) || id <= 0 || ids.has(id) || typeof seconds !== "number"
        || !Number.isFinite(seconds) || seconds < MIN_SCRIPT_TIMER_SECONDS || typeof repeat !== "boolean") {
      throw new Error("Неверный таймер");
    }
    ids.add(id);
    return [id, seconds, repeat];
  });
}

export class WorkerTimers {
  private readonly timers = new Map<number, Timer>();
  private nextRunId = 1;

  constructor(private readonly due: (runId: number, timerId: number) => void) {}

  activeIds(): number[] { return Array.from(this.timers.keys()); }

  reconcile(specs: readonly TimerSpec[]): void {
    for (const [id, timer] of this.timers) {
      if (!specs.some((spec) => spec[0] === id)) {
        clearTimeout(timer.handle);
        this.timers.delete(id);
      }
    }
    for (const spec of specs) {
      const id = spec[0];
      let timer = this.timers.get(id);
      if (!timer) {
        timer = { spec };
        this.timers.set(id, timer);
      }
      if (timer.handle === undefined && timer.runId === undefined) this.arm(timer, spec[1] * 1000);
    }
  }

  take(runId: number, timerId: number): boolean {
    const timer = this.timers.get(timerId);
    if (!timer || timer.runId !== runId) return false;
    timer.runId = undefined;
    if (!timer.spec[2]) this.timers.delete(timerId);
    return true;
  }

  private arm(timer: Timer, remaining: number): void {
    const delay = Math.min(remaining, MAX_DELAY_MS);
    timer.handle = setTimeout(() => {
      timer.handle = undefined;
      if (remaining > delay) {
        this.arm(timer, remaining - delay);
        return;
      }
      timer.runId = this.nextRunId++;
      this.due(timer.runId, timer.spec[0]);
    }, delay);
  }
}
