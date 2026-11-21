import { expect, test } from "vitest";
import type { FrameMetrics } from "@app/ports/frame-metrics";
import { GpuPassTimer, PASS_NAMES } from "@infra/webgl2/gpu-pass-timer";
import { RenderFrame } from "@app/dto/render-frame";
import { PassGraph } from "@infra/webgl2/pass-graph";

interface Query { available: boolean; nanoseconds: number }

class MemoryQueries {
  readonly QUERY_RESULT_AVAILABLE = 1;
  readonly QUERY_RESULT = 2;
  readonly queries: Query[] = [];
  durationNs = 500_000;
  disjoint = false;
  issued = 0;

  createQuery(): Query {
    const query = { available: true, nanoseconds: 0 };
    this.queries.push(query);
    return query;
  }

  beginQuery(_target: number, query: Query): void {
    if (!query.available) throw new Error("Query overwritten before completion");
    query.available = false;
    query.nanoseconds = this.durationNs;
    this.issued++;
  }

  endQuery(): void {}

  getQueryParameter(query: Query, parameter: number): boolean | number {
    if (parameter === this.QUERY_RESULT_AVAILABLE) return query.available;
    if (!query.available) throw new Error("Blocking query read");
    return query.nanoseconds;
  }

  getParameter(): boolean {
    const result = this.disjoint;
    this.disjoint = false;
    return result;
  }

  complete(): void {
    for (const query of this.queries) query.available = true;
  }
}

class MemoryMetrics implements FrameMetrics {
  readonly samples: [number, number][] = [];
  rendered(): void {}
  resetCadence(): void { this.resetGpu(); }
  resetGpu(): void { this.samples.length = 0; }
  gpuRecorded(time: number, duration: number): void { this.samples.push([time, duration]); }
}

function setup() {
  const gl = new MemoryQueries();
  const metrics = new MemoryMetrics();
  const timer = new GpuPassTimer(gl as unknown as WebGL2RenderingContext,
    { TIME_ELAPSED_EXT: 3, GPU_DISJOINT_EXT: 4 }, metrics);
  const graph = new PassGraph(timer);
  const frame = new RenderFrame(0, 0);
  for (const pass of PASS_NAMES) graph.add(pass, () => {});
  function render(time: number, calibrating = false, probe = true): void {
    timer.beginFrame(time, calibrating);
    if (probe) graph.run(frame);
    else graph.runBeforeLast(frame);
    timer.endFrame();
  }
  return { gl, timer, metrics, render };
}

test("keeps P12 timing across frames in which the readback was skipped", () => {
  const { gl, timer, metrics, render } = setup();
  timer.startCalibration();
  timer.finishCalibration(5);
  render(1, true, false);
  gl.complete();
  timer.poll();

  render(2, false, false);
  gl.complete();
  timer.poll();
  expect(timer.averages.at(-1)).toBeNaN();

  render(3);
  gl.complete();
  timer.poll();
  expect(timer.averages.at(-1)).toBe(0.5);
  gl.durationNs = 1_000_000;
  render(4, false, false);
  gl.complete();
  timer.poll();
  expect(timer.averages.at(-1)).toBe(0.5);
  expect(metrics.samples.at(-1)).toEqual([4, PASS_NAMES.length - 1]);
});

test("checks GPU timing against the paired sync series before publishing live samples", () => {
  const { gl, timer, metrics, render } = setup();
  render(1);
  expect(gl.issued).toBe(0);
  expect(timer.startCalibration()).toBe(true);
  timer.finishCalibration(4);
  render(2, true);
  render(3, true);
  timer.poll();
  expect(timer.reliability).toBe("unverified");
  gl.complete();
  timer.poll();
  expect(timer.reliability).toBe("reliable");
  expect(metrics.samples).toEqual([]);

  for (let time = 10; time < 15; time++) render(time);
  expect(gl.issued).toBe(6 * PASS_NAMES.length);
  timer.poll();
  expect(metrics.samples).toEqual([]);
  gl.complete();
  timer.poll();
  expect(metrics.samples).toEqual([[10, 0.5 * PASS_NAMES.length], [11, 0.5 * PASS_NAMES.length],
    [12, 0.5 * PASS_NAMES.length], [13, 0.5 * PASS_NAMES.length]]);
  gl.durationNs = 1_000_000;
  render(20);
  gl.complete();
  timer.poll();
  expect(timer.averages[0]).toBeCloseTo(0.6);
});

test("discards disjoint slots without reusing their outstanding queries", () => {
  const { gl, timer, metrics, render } = setup();
  timer.startCalibration();
  timer.finishCalibration(4);
  render(1, true);
  gl.complete();
  timer.poll();

  render(2);
  gl.disjoint = true;
  timer.poll();
  render(3);
  gl.complete();
  timer.poll();
  expect(metrics.samples).toEqual([[3, 0.5 * PASS_NAMES.length]]);
});

test("keeps false high GPU timings out of the live window", () => {
  const { gl, timer, render } = setup();
  timer.startCalibration();
  timer.finishCalibration(1.7);
  gl.durationNs = 4_000_000;
  render(1, true);
  gl.complete();
  timer.poll();
  expect(timer.reliability).toBe("unreliable");
  render(2);
  expect(gl.issued).toBe(PASS_NAMES.length);
});
