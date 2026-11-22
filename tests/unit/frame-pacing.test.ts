import { expect, test } from "vitest";
import { FramePacing } from "@app/engine/frame-pacing";

function metrics(hz: number, gpuP95: number | null) {
  const refreshMs = 1000 / hz;
  return { refreshMs, gpuP95, frameP50: refreshMs, frameP95: refreshMs, cpuP95: 1 };
}

test.each([
  [144, 6.8, 2], // UHD 730
  [144, 3.3, 1], // GTX 1080 Ti
  [60, 9.7, 1],  // UHD 730 at 60 Hz
  [120, 7.5, 2],
  [240, 6.8, 3],
  [144, 20, 2],  // A slower pace would fall below the target.
])("at %i Hz with GPU p95 %s ms uses every %i refresh callbacks", (hz, gpu, k) => {
  const pacing = new FramePacing();
  pacing.observe(metrics(hz, gpu), 0);
  pacing.observe(metrics(hz, gpu), 500);
  expect(pacing.k).toBe(k);
});

test("unreliable timers use sustained missed refreshes together with CPU pressure", () => {
  const pacing = new FramePacing();
  const stalled = { ...metrics(144, null), frameP50: 7, frameP95: 14, frameP99: 20.9, cpuP95: 16.7 };
  pacing.observe(stalled, 0);
  pacing.observe(stalled, 499);
  expect(pacing.k).toBe(1);
  pacing.observe(stalled, 500);
  expect(pacing.k).toBe(2);

  const paced = { ...stalled, frameP50: 13.9, frameP95: 13.9, cpuP95: 1.5 };
  for (let time = 1000; time <= 15000; time += 250) pacing.observe(paced, time);
  expect(pacing.k).toBe(2);

  pacing.reset();
  const lowCpu = { ...stalled, cpuP95: 1.5 };
  pacing.observe(lowCpu, 0);
  pacing.observe(lowCpu, 500);
  expect(pacing.k).toBe(1);
});

test("speeds up after five seconds of continuous extra GPU headroom", () => {
  const pacing = new FramePacing();
  pacing.observe(metrics(144, 6.8), 0);
  pacing.observe(metrics(144, 6.8), 500);
  pacing.observe(metrics(144, 4.5), 1000);
  pacing.observe(metrics(144, 5.1), 5999); // Fits 80%, but interrupts the 70% recovery window.
  expect(pacing.k).toBe(2);
  pacing.observe(metrics(144, 4.5), 6000);
  pacing.observe(metrics(144, 4.5), 10999);
  expect(pacing.k).toBe(2);
  pacing.observe(metrics(144, 4.5), 11000);
  expect(pacing.k).toBe(1);
});

test("immediately respects the cadence limit when the display period increases", () => {
  const pacing = new FramePacing();
  pacing.observe(metrics(240, 6.8), 0);
  pacing.observe(metrics(240, 6.8), 500);
  expect(pacing.k).toBe(3);
  expect(pacing.observe(metrics(60, null), 750)).toBe(true);
  expect(pacing.k).toBe(1);
});
