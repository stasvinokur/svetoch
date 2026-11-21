import { expect, test } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";
import { PercentileWindow } from "@app/engine/percentile-window";
import { DEFAULT_REFRESH_INTERVAL, estimateRefreshInterval } from "@app/engine/refresh-interval";
import { SandboxScene } from "@app/game/sandbox-scene";
import { BenchmarkRun } from "@infra/browser/benchmark-run";
import { BrowserFrameMetrics } from "@infra/browser/browser-frame-metrics";

const JITTERED_120_HZ = [8.3, 8.42, 7.4, 9.3, 8.33, 8.17, 8.44, 8.3, 8.39, 8.28];
const OBSERVED_120_HZ = { value: 1000 / 120, observed: true };

function samples(pattern: readonly number[], count = 120): PercentileWindow {
  const intervals = new PercentileWindow(count);
  let time = 0;
  for (let i = 0; i < count; i++) {
    const interval = pattern[i % pattern.length];
    time += interval;
    intervals.push(interval, time);
  }
  return intervals;
}

test("estimates 120 Hz despite short and long jitter outliers", () => {
  const intervals = samples(JITTERED_120_HZ);
  expect(intervals.percentile(0.1)).toBe(7.4);
  expect(estimateRefreshInterval(intervals, DEFAULT_REFRESH_INTERVAL)).toEqual(OBSERVED_120_HZ);
});

test("estimates 60 Hz when occasional frames miss a refresh", () => {
  const intervals = samples([16.62, 16.71, 16.65, 16.68, 16.73, 16.6, 16.66, 16.69, 16.67, 33.3]);
  expect(estimateRefreshInterval(intervals, DEFAULT_REFRESH_INTERVAL)).toEqual({ value: 1000 / 60, observed: true });
});

test("estimates 144 Hz from a cluster of direct observations", () => {
  const intervals = samples([6.92, 6.97, 6.94, 13.89, 6.95]);
  expect(estimateRefreshInterval(intervals, DEFAULT_REFRESH_INTERVAL)).toEqual({ value: 1000 / 144, observed: true });
});

test("requires sustained evidence for a shorter period", () => {
  expect(estimateRefreshInterval(samples([6.94], 11), OBSERVED_120_HZ)).toEqual(OBSERVED_120_HZ);
  const intervals = samples([8.33], 120);
  for (let i = 0; i < 12; i++) intervals.push(6.94, 1100 + i * 6.94);
  expect(estimateRefreshInterval(intervals, OBSERVED_120_HZ)).toEqual(OBSERVED_120_HZ);
});

test("keeps the established refresh period during overload", () => {
  const intervals = samples([20, 25, 33.3, 40]);
  expect(estimateRefreshInterval(intervals, DEFAULT_REFRESH_INTERVAL)).toEqual(DEFAULT_REFRESH_INTERVAL);
  expect(estimateRefreshInterval(intervals, OBSERVED_120_HZ)).toEqual(OBSERVED_120_HZ);
});

test("ignores a doubled cadence when direct 120 Hz intervals are present below the confirmation threshold", () => {
  const intervals = samples([8.33, 16.67, 16.67, 16.67, 16.67, 16.67]);
  expect(estimateRefreshInterval(intervals, DEFAULT_REFRESH_INTERVAL)).toEqual(DEFAULT_REFRESH_INTERVAL);
});

test("changes a confirmed period only after sustained evidence of a slower cadence", () => {
  const slower = [16.67, 16.66, 16.68, 16.67, 16.67, 16.66, 16.67, 16.68, 16.67, 33.3];
  expect(estimateRefreshInterval(samples(slower, 45), OBSERVED_120_HZ)).toEqual(OBSERVED_120_HZ);
  expect(estimateRefreshInterval(samples(slower), OBSERVED_120_HZ))
    .toEqual({ value: 1000 / 60, observed: true });
});

test("learns 60 Hz when rAF resumes at a slower rate after a cadence reset", () => {
  const metrics = new BrowserFrameMetrics();
  for (let i = 0; i <= 30; i++) metrics.observeRaf(i * 1000 / 120);
  expect(metrics.snapshot(250, false).refreshInterval).toEqual(OBSERVED_120_HZ);
  metrics.resetCadence();
  for (let i = 0; i <= 75; i++) metrics.observeRaf(2000 + i * 1000 / 60);
  expect(metrics.snapshot(3250, false).refreshInterval).toEqual({ value: 1000 / 60, observed: true });
});

test("estimates 75 Hz from direct observations", () => {
  expect(estimateRefreshInterval(samples([13.32, 13.4, 13.23, 26.67]), DEFAULT_REFRESH_INTERVAL))
    .toEqual({ value: 1000 / 75, observed: true });
});

test.each([[13.9, 20.8], [13.82, 20.8], [16.67, 25]])("keeps %s / %s ms skipped-refresh clusters unconfirmed", (first, second) => {
  const intervals = samples([first, first, second]);
  expect(estimateRefreshInterval(intervals, DEFAULT_REFRESH_INTERVAL)).toEqual(DEFAULT_REFRESH_INTERVAL);
});

function runBenchmark(pattern: readonly number[], injectMiss: boolean) {
  const metrics = new BrowserFrameMetrics();
  const scene = new SandboxScene(null, 1, 0, true);
  const bench = new BenchmarkRun(5, scene);
  const frame = new RenderFrame(0, scene.emitterCapacity);
  let time = 0;
  let nextSnapshot = 250;
  let injected = false;
  bench.start(0);
  for (let i = 0; !bench.completed; i++) {
    metrics.observeRaf(time);
    frame.clear();
    bench.buildFrame(frame, time);
    bench.recordFrame(1, frame.emitterCount);
    if (time >= nextSnapshot && !bench.completed) {
      metrics.snapshot(time, false);
      nextSnapshot += 250;
    }
    if (injectMiss && !injected && time >= 4000) {
      time += 1000 / 60;
      injected = true;
    } else {
      time += pattern[i % pattern.length];
    }
  }
  const refreshBeforeReset = metrics.snapshot(time, false).refreshInterval;
  metrics.resetCadence();
  const refresh = metrics.snapshot(time, false).refreshInterval;
  expect(refresh).toEqual(refreshBeforeReset);
  return bench.summarize(refresh);
}

test.each([false, true])("reports only real long frames at 120 Hz, with a missed refresh %s", (missed) => {
  const report = runBenchmark(JITTERED_120_HZ, missed);
  expect(report.refreshIntervalMs).toMatchObject(OBSERVED_120_HZ);
  expect(report.frameIntervalMs.p95).toBeCloseTo(9.3);
  expect(report.longFrameShare.thresholdMultiplier).toBe(1.25);
  expect(report.longFrameShare.value).toBe(missed ? 1 / report.sampleCount : 0);
  expect(report.longFrameShareTarget60.value).toBe(0);
});

test.each([[1000 / 144, 1, 1 / 3], [1000 / 30, 0, 0]])(
  "counts long frames for the display and target 60 FPS at a %s ms refresh period",
  (refreshMs, displayShare, targetShare) => {
    const bench = new BenchmarkRun(1, { seekBenchmarkCamera() {}, buildFrame() {} });
    const frame = new RenderFrame(0, 0);
    bench.start(0);
    for (const time of [0, 13.875, 34.75, 62.5]) {
      bench.buildFrame(frame, time);
      bench.recordFrame(1, 0);
    }
    const report = bench.summarize({ value: refreshMs, observed: true });
    expect(report.sampleCount).toBe(3);
    expect(report.longFrameShare.value).toBe(displayShare);
    expect(report.longFrameShareTarget60).toMatchObject({
      value: targetShare,
      targetFrameIntervalMs: 16.7,
      thresholdMs: 1.25 * Math.max(refreshMs, 16.7),
    });
  },
);

test("labels the long-frame share as assumption-based when 144 Hz is GPU-bound from the first frame", () => {
  const report = runBenchmark([13.9, 13.82, 20.8, 27.8], false);
  expect(report.refreshIntervalMs).toMatchObject(DEFAULT_REFRESH_INTERVAL);
  expect(report.longFrameShare.source).toContain("предполагаемый период");
  expect(report.longFrameShare.value).toBeCloseTo(0.25, 1);
});
