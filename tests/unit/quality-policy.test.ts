import { expect, test } from "vitest";
import {
  initialQuality, qualityPolicy, type QualityMetrics, type QualityPrediction, type QualityState, type QualityStep,
} from "@app/engine/quality-policy";

const base: QualityMetrics = {
  gpuP95: 8, cpuP95: 1, frameP95: 16.8, rafP05: 16.4, rafP95: 16.8, rafP99: 17, refreshMs: 1000 / 60, pacingK: 1,
};
const overload = { ...base, gpuP95: 12, frameP95: 21 };
const headroom = { ...base, gpuP95: 4 };
const pixels = 1920 * 1080;
const prediction: QualityPrediction = {
  pixels, nextPixels: pixels, samples: { low: { preset: "low", rcMs: 2.8, frameMs: 4.65, pixels } },
};

function replay(initial: QualityState, recorded: readonly (readonly [number, QualityMetrics])[], cost = prediction) {
  let state = initial;
  const changes: [number, QualityStep][] = [];
  for (const [time, metrics] of recorded) {
    const next = qualityPolicy(state, metrics, time, cost);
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

test("UHD 730 stays on Low throughout the 60-second replay with reliable 5.2 ms GPU p95", () => {
  const uhd = { ...headroom, gpuP95: 5.2, refreshMs: 1000 / 144, frameP95: 6.97, rafP05: 6.92, rafP95: 6.97, rafP99: 13.9 };
  const recorded = Array.from({ length: 241 }, (_, i) => [i * 250, uhd] as const);
  expect(replay(initialQuality(2, 0), recorded).changes).toEqual([]);
});

test("a strong GPU on Low still promotes with 1.2 ms p95", () => {
  const fast = { ...headroom, gpuP95: 1.2 };
  const recorded = Array.from({ length: 22 }, (_, i) => [i * 250, fast] as const);
  expect(replay(initialQuality(2, 0), recorded).changes).toEqual([[5000, 1]]);
});

test.each([4, null])("promotes Medium to High on the measured 9 ms cost with GPU p95 %s", (gpuP95) => {
  const medium = { preset: "medium", rcMs: 3.2, frameMs: 3.6, pixels } as const;
  const high = { preset: "high", rcMs: 8.5, frameMs: 9, pixels } as const;
  const fast = { ...base, gpuP95 };
  const wait = gpuP95 === null ? 10000 : 5000;
  const recorded = [[0, fast], [wait - 1, fast], [wait, fast]] as const;
  expect(replay(initialQuality(1, 0), recorded, { pixels, nextPixels: pixels, samples: { medium } }).changes).toEqual([]);
  expect(replay(initialQuality(1, 0), recorded, {
    pixels, nextPixels: pixels, samples: { medium, high },
  }).changes).toEqual([[wait, 0]]);
});

test.each([1.2, null])("blocks promotion on a measured over-budget High even with GPU p95 %s", (gpuP95) => {
  const medium = { preset: "medium", rcMs: 1, frameMs: 1.6, pixels } as const;
  const high = { preset: "high", rcMs: 8.5, frameMs: 9.1, pixels } as const;
  const fast = { ...base, gpuP95 };
  const wait = gpuP95 === null ? 10000 : 5000;
  const recorded = [[0, fast], [wait, fast]] as const;
  expect(replay(initialQuality(1, 0), recorded, { pixels, nextPixels: pixels, samples: { medium } }).changes).toEqual([[wait, 0]]);
  expect(replay(initialQuality(1, 0), recorded, {
    pixels, nextPixels: pixels, samples: { medium, high },
  }).changes).toEqual([]);
});

test.each([5.2, null])("UHD 730 stays on measured Medium without going to High with GPU p95 %s", (gpuP95) => {
  const medium = { preset: "medium", rcMs: 6.05, frameMs: 7.9, pixels } as const;
  const uhd = { ...base, gpuP95 };
  const recorded = Array.from({ length: 241 }, (_, i) => [i * 250, uhd] as const);
  const cost = { ...prediction, samples: { ...prediction.samples, medium } };
  expect(replay(initialQuality(1, 0), recorded, cost).changes).toEqual([]);
});

test("an over-budget forecast restarts the promotion timer even while GPU p95 is below 6 ms", () => {
  const { changes } = replay(initialQuality(2, 0), [
    [0, headroom], [4500, { ...headroom, gpuP95: 5.2 }],
    [5000, headroom], [9999, headroom], [10000, headroom],
  ]);
  expect(changes).toEqual([[10000, 1]]);
});

test.each([[2.25, [[5000, 2]]], [2.26, []]] as const)("uses the backbuffer area ratio with %s ms on half-DPR Low", (gpuP95, changes) => {
  const half = { ...headroom, gpuP95 };
  const cost = { ...prediction, pixels: 960 * 540 };
  expect(replay(initialQuality(3, 0), [[0, half], [5000, half]], cost).changes).toEqual(changes);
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

test.each([null, 4])("does not reduce quality during steady 33.3 ms browser throttling with GPU p95 %s", (gpuP95) => {
  const throttled = { ...base, gpuP95, frameP95: 33.4, rafP05: 33.1, rafP95: 33.4, rafP99: 33.7 };
  const recorded = Array.from({ length: 30 }, (_, i) => [i * 500, throttled] as const);
  expect(replay(initialQuality(1, 0), recorded).changes).toEqual([]);
});

test.each([12, 24])("reduces at 33.3 ms rAF with reliable GPU overload of %s ms", (gpuP95) => {
  const slow = { ...base, gpuP95, cpuP95: 2, frameP95: 33.3, rafP05: 33.3, rafP95: 33.3, rafP99: 33.3 };
  const recorded = Array.from({ length: 241 }, (_, i) => [i * 250, slow] as const);
  expect(replay(initialQuality(1, 0), recorded).changes).toEqual([[3000, 2], [6000, 3], [9000, 4]]);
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

test("without timers, fast intervals allow promotion only when the sync forecast fits", () => {
  const fast = { ...base, gpuP95: null };
  const recorded = [[0, fast], [10000, fast]] as const;
  const slowSync = { ...prediction, samples: { low: { preset: "low", rcMs: null, frameMs: 5.2, pixels } } } as const;
  expect(replay(initialQuality(2, 0), recorded, prediction).changes).toEqual([[10000, 1]]);
  expect(replay(initialQuality(2, 0), recorded, slowSync).changes).toEqual([]);
  expect(replay(initialQuality(2, 0), recorded, { ...prediction, samples: {} }).changes).toEqual([]);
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

test.each([[120, 2, [[10000, 3]]], [144, 2, [[10000, 3]]], [240, 3, []]] as const)(
  "uses the paced interval at %i Hz with stride %i", (hz, pacingK, missedChanges) => {
    const refreshMs = 1000 / hz;
    const paced = { ...base, refreshMs, pacingK, gpuP95: null, rafP95: refreshMs, frameP95: pacingK * refreshMs };
    expect(replay(initialQuality(0, -3000), [[0, paced], [1500, paced]]).changes).toEqual([]);
    expect(replay(initialQuality(2, -3000), [[0, paced], [10000, paced]]).changes).toEqual([[10000, 1]]);
    const missed = { ...paced, frameP95: (pacingK + 1) * refreshMs };
    expect(replay(initialQuality(2, -3000), [[0, missed], [10000, missed]]).changes).toEqual(missedChanges);
  },
);
