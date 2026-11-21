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
  for (const time of [0, 17.2, 37.2]) frame(time);
  expect(run.summarize(DEFAULT_REFRESH_INTERVAL).onTimeFrameShareTarget60.value).toBe(0.5);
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
    measuredSeconds: 0, fps: null, onTimeFrameShareTarget60: { value: null },
  });
});

test("uses a neutral version-based dev build ID and preserves the release ID", () => {
  expect(benchmarkBuildId("1.0.0")).toBe("dev:1.0.0");
  expect(benchmarkBuildId("1.0.0", { commit: "abc123", entry: "assets/index-build.js" }))
    .toBe("abc123:assets/index-build.js");
});
