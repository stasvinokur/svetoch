import { expect, test } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";
import { DEFAULT_REFRESH_INTERVAL } from "@app/engine/refresh-interval";
import { BenchmarkRun, benchmarkBuildId } from "@infra/browser/benchmark-run";
import { loadMemoryZone, zoneFixture } from "./zone-helpers";

const scene = { seekBenchmarkCamera() {}, buildFrame() {} };

function benchmark(seconds: number, route?: ConstructorParameters<typeof BenchmarkRun>[3]) {
  const run = new BenchmarkRun(seconds, scene, false, route);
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

test("strict 60 Hz counts every frame with timestamps quantized to tenths of a millisecond", () => {
  const { run, frame } = benchmark(60);
  for (let i = 0; i <= 3600; i++) frame(Math.round(i * 10_000 / 60) / 10);
  const report = run.summarize(DEFAULT_REFRESH_INTERVAL);
  expect(report.sampleCount).toBe(3420);
  expect(report.onTimeFrameShareTarget60Strict.value).toBe(1);
});

test.each([[16.700, 1], [16.701, 0]])("strict target classifies %f ms at microsecond precision", (ms, share) => {
  const { run, frame } = benchmark(1);
  frame(60_000);
  frame(60_000 + ms);
  expect(run.summarize(DEFAULT_REFRESH_INTERVAL).onTimeFrameShareTarget60Strict.value).toBe(share);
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
    longFrames: [],
  });
});

test("keeps the 64 longest intervals and classifies them using the final refresh period", () => {
  const { run, frame } = benchmark(60);
  const refresh = { value: 20, observed: true };
  frame(0);
  for (let i = 1; i <= 65; i++) frame(i * 50); // Exactly 2.5 periods.
  frame(4350);
  frame(4360);
  const { longFrames } = run.summarize(refresh);
  expect(longFrames).toHaveLength(64);
  expect(longFrames[0]).toEqual({ zone: "sandbox", atMs: 0, durationMs: 50 });
  expect(longFrames[62].atMs).toBe(3100);
  expect(longFrames[63]).toEqual({ zone: "sandbox", atMs: 3250, durationMs: 1100 });
  expect(run.summarize({ value: 21, observed: true }).longFrames).toEqual([longFrames[63]]);
});

test("dates long frames from each zone entry and excludes loading and hidden gaps", async () => {
  const definition = zoneFixture();
  const { width, height } = definition;
  const route = await Promise.all(["zone1", "zone2"].map(async (id) => ({
    zone: await loadMemoryZone({ ...definition, id, version: 1, materials: "material.png" },
      width, height, new Uint8Array(width * height)),
    fraction: 0.5,
    seconds: 1,
  })));
  const { run, frame } = benchmark(2, route);
  frame(100);
  frame(150);
  for (let time = 170; time <= 1110; time += 20) frame(time);
  run.switchZone(scene);
  frame(2110);
  frame(2120);
  frame(2190);
  run.resetFrameTime();
  frame(5000);
  frame(5050);
  expect(run.summarize(DEFAULT_REFRESH_INTERVAL).longFrames).toEqual([
    { zone: "zone1", atMs: 0, durationMs: 50 },
    { zone: "zone2", atMs: 10, durationMs: 70 },
    { zone: "zone2", atMs: 80, durationMs: 50 },
  ]);
  expect(run.summarizeTour("zone2", 0, DEFAULT_REFRESH_INTERVAL).loading).toEqual({ count: 1, excludedMs: 1000 });
});

test("uses a neutral version-based dev build ID and preserves the release ID", () => {
  expect(benchmarkBuildId("1.0.0")).toBe("dev:1.0.0");
  expect(benchmarkBuildId("1.0.0", { commit: "abc123", entry: "assets/index-build.js" }))
    .toBe("abc123:assets/index-build.js");
});
