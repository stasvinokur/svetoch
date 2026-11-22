import { afterEach, expect, test, vi } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";
import { FrameOrchestrator } from "@app/engine/frame-orchestrator";
import type { Renderer } from "@app/ports/renderer";
import { FixedStep } from "@domain/engine/sim/fixed-step";
import { BrowserFrameMetrics } from "@infra/browser/browser-frame-metrics";
import { RafScheduler } from "@infra/browser/raf-scheduler";

class AnimationFrames {
  private callback: FrameRequestCallback | undefined;
  private id = 0;

  requestAnimationFrame(callback: FrameRequestCallback): number {
    this.callback = callback;
    return ++this.id;
  }

  cancelAnimationFrame(id: number): void {
    if (id === this.id) this.callback = undefined;
  }

  frameAt(time: number): void {
    const callback = this.callback;
    this.callback = undefined;
    callback?.(time);
  }
}

function setup() {
  const browser = new AnimationFrames();
  vi.stubGlobal("window", browser);
  vi.stubGlobal("document", Object.assign(new EventTarget(), { hidden: false }));
  return browser;
}

afterEach(() => vi.unstubAllGlobals());

test("uses frame timestamps for cadence and fixed steps while CPU measures elapsed work", () => {
  const browser = setup();
  const metrics = new BrowserFrameMetrics();
  const scheduler = new RafScheduler(metrics.observeRaf);
  const timestamps: (number | undefined)[] = [];
  let cpuClock = 0;
  let steps = 0;
  const renderer: Renderer = {
    render(_frame, time) {
      timestamps.push(time);
      cpuClock += 3;
    },
    resize() {},
    onStateChange() { return () => {}; },
  };
  const loop = new FrameOrchestrator(scheduler, new FixedStep(), renderer, new RenderFrame(0, 0), () => {
    steps++;
    cpuClock += 2;
  }, () => { cpuClock++; }, undefined, { clock: { now: () => cpuClock }, metrics });
  loop.start();

  for (const [frameTime, callbackTime] of [[100, 101], [109, 116], [118, 120]]) {
    cpuClock = callbackTime;
    browser.frameAt(frameTime);
  }

  const observed = metrics.snapshot(cpuClock, false);
  expect(timestamps).toEqual([100, 109, 118]);
  expect(steps).toBe(1);
  expect(observed.frameP95).toBe(9);
  expect(observed.rafP95).toBe(9);
  expect(observed.cpuP95).toBe(6);
  loop.stop();
});

test("Potato renders one in four 120 Hz frames and observes all refreshes", () => {
  const browser = setup();
  const raw: number[] = [];
  const delivered: number[] = [];
  const scheduler = new RafScheduler((time) => raw.push(time));
  scheduler.setPotatoCap(true);
  scheduler.setVsyncStride(3);
  scheduler.start((time) => delivered.push(time), () => {});
  const times = Array.from({ length: 12 }, (_, i) => 100 + i * (1000 / 120));
  for (const time of times) browser.frameAt(time);

  expect(raw).toEqual(times);
  expect(delivered).toEqual([times[0], times[4], times[8]]);
  scheduler.stop();
});

test("paces renders at the configured stride while measuring every raw rAF", () => {
  const browser = setup();
  const metrics = new BrowserFrameMetrics();
  const scheduler = new RafScheduler(metrics.observeRaf);
  const rendered: number[] = [];
  const period = 1000 / 144;
  scheduler.start((time) => { rendered.push(time); metrics.rendered(time, 1); }, () => {});
  for (let i = 0; i < 20; i++) browser.frameAt(i * period);
  scheduler.setVsyncStride(2);
  metrics.resetFrameCadence();
  for (let i = 20; i < 26; i++) browser.frameAt(i * period);

  expect(rendered.slice(-4)).toEqual([19, 21, 23, 25].map((i) => i * period));
  expect(metrics.snapshot(26 * period, false, 2)).toMatchObject({
    refreshInterval: { value: period, observed: true }, pacingK: 2,
  });
  expect(metrics.snapshot(26 * period, false).frameP95).toBeCloseTo(2 * period);
  scheduler.stop();
});
