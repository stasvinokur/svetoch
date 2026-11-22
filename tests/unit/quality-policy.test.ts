import { expect, test } from "vitest";
import {
  initialQuality, qualityPolicy, type QualityMetrics, type QualityPrediction, type QualityState, type QualityStep,
} from "@app/engine/quality-policy";

const base: QualityMetrics = {
  gpuP95: 8, cpuP95: 1, frameP95: 16.8, rafP05: 16.4, rafP95: 16.8, rafP99: 17, refreshMs: 1000 / 60, pacingK: 1,
};
const overload = { ...base, gpuP95: 18, frameP95: 21 };
const headroom = { ...base, gpuP95: 4 };
const pixels = 1920 * 1080;
const halfPixels = 960 * 540;
const hd620 = {
  low: { preset: "low", rcMs: 8.5, frameMs: 13, pixels },
  medium: { preset: "medium", rcMs: 16.25, frameMs: 21.75, pixels },
  potato: { preset: "potato", rcMs: 5, frameMs: 8.75, pixels },
} as const;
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

test("a GPU on Low can promote with 5.2 ms p95 when the projected Medium fits", () => {
  const fast = { ...headroom, gpuP95: 5.2 };
  const recorded = Array.from({ length: 22 }, (_, i) => [i * 250, fast] as const);
  expect(replay(initialQuality(2, 0), recorded).changes).toEqual([[5000, 1]]);
});

test.each([6.7, null])("promotes Medium to High on the measured 13 ms cost with GPU p95 %s", (gpuP95) => {
  const medium = { preset: "medium", rcMs: 6.05, frameMs: 7.9, pixels } as const;
  const high = { preset: "high", rcMs: 12, frameMs: 13, pixels } as const;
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
  const high = { preset: "high", rcMs: 15, frameMs: 16, pixels } as const;
  const fast = { ...base, gpuP95 };
  const wait = gpuP95 === null ? 10000 : 5000;
  const recorded = [[0, fast], [wait, fast]] as const;
  expect(replay(initialQuality(1, 0), recorded, { pixels, nextPixels: pixels, samples: { medium } }).changes).toEqual([[wait, 0]]);
  expect(replay(initialQuality(1, 0), recorded, {
    pixels, nextPixels: pixels, samples: { medium, high },
  }).changes).toEqual([]);
});

test.each([[60, 1], [144, 2]])("UHD 730 stays on Medium at %i Hz with stride %i", (hz, pacingK) => {
  const medium = { preset: "medium", rcMs: 6.05, frameMs: 7.9, pixels } as const;
  const refreshMs = 1000 / hz;
  const cost = { ...prediction, samples: { ...prediction.samples, medium } };
  for (const gpuP95 of [6.7, 6.9, 8.5, 9.7, null]) {
    const uhd = { ...base, gpuP95, refreshMs, pacingK, frameP95: refreshMs * pacingK, rafP95: refreshMs };
    const recorded = Array.from({ length: 241 }, (_, i) => [i * 250, uhd] as const);
    expect(replay(initialQuality(1, 0), recorded, cost).changes).toEqual([]);
  }
});

test("an over-budget forecast restarts the promotion timer while the current GPU p95 still fits", () => {
  const { changes } = replay(initialQuality(2, 0), [
    [0, headroom], [4500, { ...headroom, gpuP95: 8.5 }],
    [5000, headroom], [9999, headroom], [10000, headroom],
  ]);
  expect(changes).toEqual([[10000, 1]]);
});

test.each([[12.8, [[5000, 2]]], [13, []]] as const)("scales only the backbuffer work with %s ms on half-DPR Low", (gpuP95, changes) => {
  const half = { ...headroom, gpuP95 };
  const cost = { ...prediction, pixels: halfPixels, samples: {} };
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

test.each([null, 13])("holds quality during steady 33.3 ms browser throttling with GPU p95 %s", (gpuP95) => {
  const throttled = { ...base, gpuP95, frameP95: 33.4, rafP05: 33.1, rafP95: 33.4, rafP99: 33.7 };
  const recorded = Array.from({ length: 30 }, (_, i) => [i * 500, throttled] as const);
  expect(replay(initialQuality(1, 0), recorded).changes).toEqual([]);
});

test.each([18, 24])("reduces at 33.3 ms rAF with reliable GPU overload of %s ms", (gpuP95) => {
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
  const slowSync = { ...prediction, samples: { low: { preset: "low", rcMs: null, frameMs: 8.5, pixels } } } as const;
  expect(replay(initialQuality(2, 0), recorded, prediction).changes).toEqual([[10000, 1]]);
  expect(replay(initialQuality(2, 0), recorded, slowSync).changes).toEqual([]);
  expect(replay(initialQuality(2, 0), recorded, { ...prediction, samples: {} }).changes).toEqual([]);
});

test("distinguishes the Potato frame cap from actual refresh headroom", () => {
  const capped = { ...base, gpuP95: null, frameP95: 33.5 };
  const cost = { ...prediction, nextPixels: halfPixels, samples: { potato: hd620.potato } };
  expect(replay(initialQuality(4, 0), [[0, capped], [10000, capped]], cost).changes).toEqual([[10000, 3]]);
  const delayedRaf = { ...capped, rafP95: 22 };
  expect(replay(initialQuality(4, 0), [[0, delayedRaf], [10000, delayedRaf]], cost).changes).toEqual([]);
});

test("HD 620 Firefox recovers from capped Potato to full Low and holds there", () => {
  const low = { ...base, gpuP95: null };
  const capped = { ...low, frameP95: 33.3, rafP05: 33.3, rafP95: 33.3, rafP99: 33.3 };
  const fromPotato = replay(initialQuality(4, 0), [[0, capped], [10000, capped]], {
    pixels, nextPixels: halfPixels, samples: hd620,
  });
  expect(fromPotato.changes).toEqual([[10000, 3]]);
  const fromHalf = replay(fromPotato.state, [[12500, low], [22500, low]], {
    pixels: halfPixels, nextPixels: pixels, samples: hd620,
  });
  expect(fromHalf.changes).toEqual([[22500, 2]]);
  expect(replay(fromHalf.state, [[25000, low], [85000, low]], { pixels, nextPixels: pixels, samples: hd620 }).changes)
    .toEqual([]);
});

test.each([[11, 11, 2], [13, 12, 2], [13, 13.5, 3]] as const)(
  "HD 620 Chrome recovers from %s ms Potato with %s ms on half-DPR Low and settles at step %i", (potatoP95, halfP95, step) => {
    const capped = { ...base, gpuP95: potatoP95, frameP95: 33.3, rafP05: 33.3, rafP95: 33.3, rafP99: 33.3 };
    const samples = { potato: { ...hd620.potato, frameMs: 9.25 } };
    const fromPotato = replay(initialQuality(4, 0), [[0, capped], [5000, capped]], {
      pixels, nextPixels: halfPixels, samples,
    });
    expect(fromPotato.changes).toEqual([[5000, 3]]);

    // The report contains Potato GPU p95 only. Exercise both outcomes for the unmeasured Low tiers.
    const half = { ...base, gpuP95: halfP95 };
    const fromHalf = replay(fromPotato.state, [[7500, half], [12500, half]], { pixels: halfPixels, nextPixels: pixels, samples });
    expect(fromHalf.state.step).toBe(step);
    const stable = step === 2 ? { ...base, gpuP95: 13 } : half;
    const recorded = Array.from({ length: 241 }, (_, i) => [15000 + i * 250, stable] as const);
    expect(replay(fromHalf.state, recorded, { pixels: step === 2 ? pixels : halfPixels, nextPixels: pixels, samples }).changes)
      .toEqual([]);
  },
);

test.each([["GTX 1080 Ti", 3.3, 144], ["M4 Pro", null, 120]] as const)(
  "%s stays on High", (_gpu, gpuP95, hz) => {
    const refreshMs = 1000 / hz;
    const high = { ...base, gpuP95, refreshMs, frameP95: refreshMs, rafP95: refreshMs };
    expect(replay(initialQuality(0, 0), [[0, high], [60000, high]]).changes).toEqual([]);
  },
);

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
