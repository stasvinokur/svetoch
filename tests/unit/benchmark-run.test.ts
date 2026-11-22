import { expect, test } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";
import { DEFAULT_REFRESH_INTERVAL } from "@app/engine/refresh-interval";
import { BenchmarkRun, benchmarkBuildId } from "@infra/browser/benchmark-run";

function benchmark(seconds: number) {
  const run = new BenchmarkRun(seconds, { seekBenchmarkCamera() {}, buildFrame() {} });
  const frame = new RenderFrame(0, 0);
  run.start(1);
  return {
    run,
    frame(time: number) {
      run.buildFrame(frame, time);
      run.recordFrame(2, 0);
    },
  };
}

test("reports a steady 50 FPS even though every frame passes the 1.25× threshold", () => {
  const { run, frame } = benchmark(4);
  for (let time = 0; time <= 4000; time += 20) frame(time);
  expect(run.summarize(DEFAULT_REFRESH_INTERVAL)).toMatchObject({
    sampleCount: 50,
    measuredSeconds: 1,
    fps: 50,
    longFrameShareTarget60: { value: 0 },
    onTimeFrameShareTarget60: {
      value: 0, targetFrameIntervalMs: 16.7, jitterToleranceMs: 0.5, thresholdMs: 17.2,
    },
  });
});

test("counts acceptable target intervals including the 0.5 ms allowance", () => {
  const { run, frame } = benchmark(1);
  for (const time of [0, 16.7, 33.8, 54]) frame(time);
  const report = run.summarize(DEFAULT_REFRESH_INTERVAL);
  expect(report.onTimeFrameShareTarget60.value).toBeCloseTo(2 / 3);
  expect(report.onTimeFrameShareTarget60Strict).toMatchObject({ thresholdMs: 16.7 });
  expect(report.onTimeFrameShareTarget60Strict.value).toBeCloseTo(1 / 3);
});

test("groups jittered intervals by refresh count and records pacing alongside quality", () => {
  const { run, frame } = benchmark(1);
  const period = 1000 / 144;
  let time = 0;
  frame(time);
  for (const interval of [period + 0.1, 2 * period, 3 * period - 0.1, 3 * period + 0.1, 5 * period]) {
    frame(time += interval);
  }
  run.recordPacingChange(2);
  run.recordPacingChange(2);
  run.recordChange(4);
  run.recordPacingChange(null);
  const report = run.summarize({ value: period, observed: true });
  expect(report.vsyncs).toEqual({ "1": 0.2, "2": 0.2, "3": 0.4, "4+": 0.2 });
  expect(report.initialPacingK).toBe(1);
  expect(report.pacingK).toBeNull();
  expect(report.pacingChanges).toEqual([{ atMs: 97, k: 2 }, { atMs: 97, k: null }]);
  expect(report.changes).toEqual([{ atMs: 97, preset: "potato", step: 4 }]);
});

test("includes a stall crossing the deadline and disregards hidden time", () => {
  const { run, frame } = benchmark(1);
  frame(0);
  frame(150);
  run.resetFrameTime();
  frame(30_000);
  frame(30_800);
  frame(31_300);
  expect(run.completed).toBe(true);
  expect(run.summarize(DEFAULT_REFRESH_INTERVAL)).toMatchObject({
    sampleCount: 3, measuredSeconds: 1.45, fps: 3000 / 1450,
    frameIntervalMs: { p95: 800 }, cpuP95Ms: { value: 2 },
  });
});

test("has no FPS or timely share before an interval is measured", () => {
  const { run, frame } = benchmark(1);
  frame(0);
  expect(run.summarize(DEFAULT_REFRESH_INTERVAL)).toMatchObject({
    measuredSeconds: 0, fps: null, vsyncs: null, onTimeFrameShareTarget60: { value: null },
    onTimeFrameShareTarget60Strict: { value: null },
  });
});

test("uses a neutral version-based dev build ID and preserves the release ID", () => {
  expect(benchmarkBuildId("1.0.0")).toBe("dev:1.0.0");
  expect(benchmarkBuildId("1.0.0", { commit: "abc123", entry: "assets/index-build.js" }))
    .toBe("abc123:assets/index-build.js");
});
