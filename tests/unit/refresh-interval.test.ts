import { expect, test } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";
import { PercentileWindow } from "@app/engine/percentile-window";
import { DEFAULT_REFRESH_INTERVAL_MS, estimateRefreshInterval } from "@app/engine/refresh-interval";
import { SandboxScene } from "@app/game/sandbox-scene";
import { BenchmarkRun } from "@infra/browser/benchmark-run";
import { BrowserFrameMetrics } from "@infra/browser/browser-frame-metrics";

const JITTERED_120_HZ = [8.3, 8.42, 7.4, 9.3, 8.33, 8.17, 8.44, 8.3, 8.39, 8.28];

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
  expect(estimateRefreshInterval(intervals, DEFAULT_REFRESH_INTERVAL_MS)).toBe(1000 / 120);
});

test("estimates 60 Hz when occasional frames miss a refresh", () => {
  const intervals = samples([16.62, 16.71, 16.65, 16.68, 16.73, 16.6, 16.66, 16.69, 16.67, 33.3]);
  expect(estimateRefreshInterval(intervals, DEFAULT_REFRESH_INTERVAL_MS)).toBe(1000 / 60);
});

test("estimates 144 Hz from a cluster of direct observations", () => {
  const intervals = samples([6.92, 6.97, 6.94, 13.89, 6.95]);
  expect(estimateRefreshInterval(intervals, DEFAULT_REFRESH_INTERVAL_MS)).toBe(1000 / 144);
});

test("requires sustained evidence for a shorter period", () => {
  expect(estimateRefreshInterval(samples([6.94], 11), 1000 / 120)).toBe(1000 / 120);
  const intervals = samples([8.33], 120);
  for (let i = 0; i < 12; i++) intervals.push(6.94, 1100 + i * 6.94);
  expect(estimateRefreshInterval(intervals, 1000 / 120)).toBe(1000 / 120);
});

test("keeps the established refresh period during overload", () => {
  const intervals = samples([20, 25, 33.3, 40]);
  expect(estimateRefreshInterval(intervals, 1000 / 60)).toBe(1000 / 60);
  expect(estimateRefreshInterval(intervals, 1000 / 120)).toBe(1000 / 120);
});

test.each([false, true])("reports only real long frames at 120 Hz, with a missed refresh %s", (missed) => {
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
    if (missed && !injected && time >= 4000) {
      time += 1000 / 60;
      injected = true;
    } else {
      time += JITTERED_120_HZ[i % JITTERED_120_HZ.length];
    }
  }
  metrics.resetCadence();
  const report = bench.summarize(metrics.snapshot(time, false).refreshMs);
  expect(report.refreshIntervalMs.value).toBe(1000 / 120);
  expect(report.frameIntervalMs.p95).toBeCloseTo(9.3);
  expect(report.longFrameShare.thresholdMultiplier).toBe(1.25);
  expect(report.longFrameShare.value).toBe(missed ? 1 / report.sampleCount : 0);
});
