import { expect, test } from "vitest";
import {
  initialQuality, qualityPolicy, type QualityMetrics, type QualityState, type QualityStep,
} from "@app/engine/quality-policy";

const base: QualityMetrics = {
  gpuP95: 8, cpuP95: 1, frameP95: 16.8, rafP05: 16.4, rafP95: 16.8, rafP99: 17, refreshMs: 1000 / 60,
};
const overload = { ...base, gpuP95: 12, frameP95: 21 };
const headroom = { ...base, gpuP95: 4 };

function replay(initial: QualityState, recorded: readonly (readonly [number, QualityMetrics])[]) {
  let state = initial;
  const changes: [number, QualityStep][] = [];
  for (const [time, metrics] of recorded) {
    const next = qualityPolicy(state, metrics, time);
    if (next.step !== state.step) changes.push([time, next.step]);
    state = next;
  }
  return { state, changes };
}

test("drops one step after sustained overload and holds when the lower step is in budget", () => {
  const { changes } = replay(initialQuality(0, -3000), [
    [0, overload], [500, overload], [1499, overload], [1500, overload],
    [2000, base], [5000, base], [7000, base], [9000, base],
  ]);
  expect(changes).toEqual([[1500, 1]]);
});

test("raises one step after five continuous seconds of GPU headroom", () => {
  const { changes } = replay(initialQuality(2, 0), [
    [1000, headroom], [4000, headroom], [5999, headroom], [6000, headroom], [7000, base],
  ]);
  expect(changes).toEqual([[6000, 1]]);
});

test("ignores sawtooth overload and enforces a three-second cooldown across steps", () => {
  const recorded: [number, QualityMetrics][] = [];
  for (let i = 0; i < 20; i++) recorded.push([i * 500, i % 3 === 2 ? base : overload]);
  expect(replay(initialQuality(0, -3000), recorded).changes).toEqual([]);
  expect(replay(initialQuality(0, -3000), [
    [0, overload], [1500, overload], [1750, overload], [3250, overload], [4499, overload], [4500, overload],
    [4750, overload], [7499, overload], [7500, overload], [7750, overload], [10500, overload],
  ]).changes).toEqual([[1500, 1], [4500, 2], [7500, 3], [10500, 4]]);
});

test("does not oscillate after a promotion fails at unchanged lower-tier load", () => {
  const { changes } = replay(initialQuality(2, 0), [
    [1000, headroom], [6000, headroom], [6250, overload], [7750, overload], [9000, overload],
    [9250, headroom], [15000, headroom], [25000, headroom],
    [26000, { ...headroom, gpuP95: 3 }], [31000, { ...headroom, gpuP95: 3 }],
  ]);
  expect(changes).toEqual([[6000, 1], [9000, 2], [31000, 1]]);
});

test.each([null, 12])("does not reduce quality during steady 33.3 ms browser throttling with GPU p95 %s", (gpuP95) => {
  const throttled = { ...base, gpuP95, frameP95: 33.4, rafP05: 33.1, rafP95: 33.4, rafP99: 33.7 };
  const recorded = Array.from({ length: 30 }, (_, i) => [i * 500, throttled] as const);
  expect(replay(initialQuality(1, 0), recorded).changes).toEqual([]);
});

test("requires ten seconds of interval headroom and a thirty-second wait after dropping without GPU timers", () => {
  const slow = { ...overload, gpuP95: null };
  const fast = { ...base, gpuP95: null };
  expect(replay(initialQuality(1, -3000), [
    [0, slow], [1500, slow], [2000, fast], [12000, fast], [31499, fast], [31500, fast],
  ]).changes).toEqual([[1500, 2], [31500, 1]]);
  expect(replay(initialQuality(2, -3000), [
    [0, fast], [9000, fast], [9500, base], [10000, fast], [19999, fast], [20000, fast],
  ]).changes).toEqual([[20000, 1]]);
});

test("distinguishes the Potato frame cap from actual refresh headroom", () => {
  const capped = { ...base, gpuP95: null, frameP95: 33.5 };
  expect(replay(initialQuality(4, 0), [[0, capped], [10000, capped]]).changes).toEqual([[10000, 3]]);
  const delayedRaf = { ...capped, rafP95: 22 };
  expect(replay(initialQuality(4, 0), [[0, delayedRaf], [10000, delayedRaf]]).changes).toEqual([]);
});

test("allows a promotion without GPU timers with 120 Hz jitter while missed refreshes still block it", () => {
  const fast = { ...base, gpuP95: null, refreshMs: 1000 / 120, rafP05: 7.4, rafP95: 9.3, rafP99: 9.5, frameP95: 9.3 };
  const missed = { ...fast, rafP95: 1000 / 60, frameP95: 1000 / 60 };
  expect(replay(initialQuality(2, 0), [[0, fast], [10000, fast]]).changes).toEqual([[10000, 1]]);
  expect(replay(initialQuality(2, 0), [[0, missed], [10000, missed]]).changes).toEqual([]);
});
