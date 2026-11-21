import { describe, expect, it } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";
import { drawXRayLights, XRAY_LIGHT_COUNT } from "@app/engine/xray-lights";
import { XRay } from "@app/engine/xray";
import { CADENCE_SOURCE, formatXRayReport, type XRayReport } from "@app/engine/xray-report";
import type { TimerReliability } from "@app/ports/frame-metrics";
import {
  DEBUG_VIEWS,
  type DebugSelection,
  type RendererDebug,
} from "@app/ports/renderer-debug";
import { CascadeConfig, type LightingPreset } from "@domain/engine/lighting/cascade-config";

class MemoryRendererDebug implements RendererDebug {
  readonly views = DEBUG_VIEWS;
  readonly format = "RGBA8";
  timerReliability: TimerReliability = "unreliable";
  lightingPreset: LightingPreset = "high";
  selection: DebugSelection = { view: "final" };
  bounceOverride?: boolean;
  amortizeOverride?: boolean;

  get cascadeLevels() { return CascadeConfig.forPreset(this.lightingPreset).levels; }

  setDebugView(selection: DebugSelection): void { this.selection = selection; }

  setDebugOptions(bounce: boolean | undefined, amortize: boolean | undefined): void {
    this.bounceOverride = bounce;
    this.amortizeOverride = amortize;
  }

  readPassTimings() {
    return { source: "sync-замер", passesMs: { "P1 scene_mrt": 0.18, "P11 post": 0.32 } } as const;
  }
}

describe("XRay", () => {
  it("switches between the seven views and restores the last selection on reopening", () => {
    const renderer = new MemoryRendererDebug();
    const xray = new XRay(renderer);
    expect(renderer.views).toEqual(["scene", "jfa", "distance", "cascade", "indirect", "normals", "final"]);
    expect(xray.isOpen).toBe(false);
    expect(renderer.selection).toEqual({ view: "final" });

    xray.toggle();
    expect(xray.isOpen).toBe(true);
    xray.selectView("scene");
    expect(renderer.selection).toEqual({ view: "scene", layer: "albedo" });
    xray.selectLayer("emission");
    expect(renderer.selection).toEqual({ view: "scene", layer: "emission" });
    xray.selectView("distance");
    expect(renderer.selection).toEqual({ view: "distance" });
    xray.selectView("cascade");
    expect(renderer.selection).toEqual({ view: "cascade", index: 0 });
    xray.selectView("jfa");
    xray.selectJump(3);
    expect(renderer.selection).toEqual({ view: "jfa", step: 3 });
    xray.selectView("normals");
    expect(renderer.selection).toEqual({ view: "normals" });
    xray.selectView("indirect");
    xray.selectCascade(2);
    expect(renderer.selection).toEqual({ view: "indirect", index: 2 });
    xray.selectView("final");
    expect(renderer.selection).toEqual({ view: "final", probe: 2 });
    xray.selectView("scene");
    xray.toggle();
    expect(xray.isOpen).toBe(false);
    expect(renderer.selection).toEqual({ view: "final" });
    xray.toggle();
    expect(renderer.selection).toEqual({ view: "scene", layer: "emission" });
  });

  it("clamps the cascade index at both ends and when the preset changes", () => {
    const renderer = new MemoryRendererDebug();
    const xray = new XRay(renderer);
    xray.toggle();
    xray.selectView("cascade");
    xray.stepCascade(-1);
    expect(renderer.selection).toEqual({ view: "cascade", index: 0 });
    for (let i = 0; i < 7; i++) xray.stepCascade(1);
    expect(renderer.selection).toEqual({ view: "cascade", index: 5 });

    renderer.lightingPreset = "medium";
    xray.syncPreset();
    expect(renderer.selection).toEqual({ view: "cascade", index: 4 });
    xray.toggle();
    renderer.lightingPreset = "potato";
    xray.syncPreset();
    expect(renderer.selection).toEqual({ view: "final" });
    xray.toggle();
    expect(renderer.selection).toEqual({ view: "cascade", index: 3 });
    xray.stepCascade(1);
    expect(renderer.selection).toEqual({ view: "cascade", index: 3 });
  });

  it("restores preset settings and removes the stress lights on close", () => {
    const renderer = new MemoryRendererDebug();
    renderer.lightingPreset = "potato";
    let enabled = false;
    const frame = new RenderFrame(0, XRAY_LIGHT_COUNT);
    const xray = new XRay(renderer, (active) => { enabled = active; });
    const render = () => {
      frame.clear();
      if (enabled) drawXRayLights(frame, 80, 200);
    };
    xray.toggle();
    expect(xray.bounce).toBe(true);
    expect(xray.amortize).toBe(true);
    xray.toggleBounce();
    xray.toggleAmortize();
    expect(renderer.bounceOverride).toBe(false);
    expect(renderer.amortizeOverride).toBe(false);
    xray.toggleStress();
    render();
    expect(frame.emitterCount).toBe(100);
    expect(frame.droppedEmitters).toBe(0);
    expect(new Set(frame.emitterR).size).toBeGreaterThan(5);

    xray.toggleStress();
    render();
    expect(frame.emitterCount).toBe(0);
    xray.toggleStress();
    xray.toggle();
    render();
    expect(frame.emitterCount).toBe(0);
    expect(renderer.bounceOverride).toBeUndefined();
    expect(renderer.amortizeOverride).toBeUndefined();
    expect(xray.bounce).toBe(true);
    expect(xray.amortize).toBe(true);
  });

  it("disables the stress lights and clears both timings when changing preset", () => {
    const renderer = new MemoryRendererDebug();
    let enabled = false;
    const xray = new XRay(renderer, (active) => { enabled = active; });
    xray.toggle();
    xray.toggleStress();
    expect(enabled).toBe(true);
    xray.rcBefore = 2;
    xray.rcAfter = 2.5;

    renderer.lightingPreset = "low";
    xray.syncPreset();
    expect(xray.isOpen).toBe(true);
    expect(xray.stressEnabled).toBe(false);
    expect(enabled).toBe(false);
    expect(xray.rcBefore).toBeNull();
    expect(xray.rcAfter).toBeNull();
  });

  it("requests one sync attempt when open with non-reliable timers and after invalidation", () => {
    const renderer = new MemoryRendererDebug();
    const xray = new XRay(renderer);

    expect(xray.needsAutoSync).toBe(false);
    renderer.timerReliability = "reliable";
    xray.toggle();
    expect(xray.needsAutoSync).toBe(false);
    renderer.timerReliability = "unreliable";
    expect(xray.needsAutoSync).toBe(true);
    xray.markSyncAttempt();
    xray.selectView("cascade");
    expect(xray.needsAutoSync).toBe(false);

    xray.invalidateSync();
    expect(xray.needsAutoSync).toBe(true);
    xray.markSyncAttempt();
    xray.toggle();
    xray.invalidateSync();
    expect(xray.needsAutoSync).toBe(false);
    renderer.timerReliability = "unavailable";
    xray.toggle();
    expect(xray.needsAutoSync).toBe(true);
  });
});

it("formats a single-line report with the source of each kind of timing", () => {
  const renderer = new MemoryRendererDebug();
  const report: Omit<XRayReport, "frameP95"> = {
    version: "0.2.0",
    browser: "Example Browser\nTest",
    renderer: "Example GPU",
    preset: renderer.lightingPreset,
    format: renderer.format,
    canvas: { width: 960, height: 540 },
    timings: renderer.readPassTimings(),
  };
  const line = formatXRayReport({ ...report, frameP95: 16.67 });
  expect(line).not.toMatch(/[\r\n]/);
  expect(JSON.parse(line)).toEqual({ ...report, frameP95: { ms: 16.67, source: CADENCE_SOURCE } });
  const noSamples = formatXRayReport({ ...report, timings: { source: null, passesMs: { "P11 post": null } },
    frameP95: null });
  expect(JSON.parse(noSamples)).toMatchObject({
    timings: { source: null, passesMs: { "P11 post": null } },
    frameP95: { ms: null, source: CADENCE_SOURCE },
  });
});
