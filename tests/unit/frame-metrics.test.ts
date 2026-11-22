import { expect, test } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";
import { PercentileWindow } from "@app/engine/percentile-window";
import { classifyTimers, guessQuality, predictedFrame, PROMOTION_BUDGET_MS, rcWork, type CalibrationSample } from "@app/engine/quality-calibration";
import { LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import { canvasResolution } from "@infra/browser/canvas-resolution";
import { QualityCalibrator } from "@infra/webgl2/rc/quality-calibrator";

test("orders percentiles across ring wrap, expires timed samples and counts values strictly above a threshold", () => {
  const samples = new PercentileWindow(20, 100);
  expect(samples.percentile(0.95)).toBeNull();
  for (let i = 25; i >= 1; i--) samples.push(i, 25 - i);
  expect(samples.count).toBe(20);
  expect(samples.percentile(0.50)).toBe(10);
  expect(samples.percentile(0.95)).toBe(19);
  expect(samples.percentile(0.99)).toBe(20);
  expect(samples.shareAbove(15)).toBe(0.25);
  samples.expire(120);
  expect(samples.count).toBe(5);
  expect(samples.percentile(0.50)).toBe(3);
  samples.clear();
  expect(samples.percentile(0.99)).toBeNull();
  samples.push(42, 124);
  expect(samples.percentile(0.99)).toBe(42);
});

test.each([
  ["ANGLE (Intel, Intel(R) UHD Graphics 620)", "", "low", false],
  ["ANGLE (Intel, Intel(R) HD Graphics 620 (0x00005916), Direct3D11)", "", "low", false],
  ["ANGLE (Intel, Intel(R) HD Graphics 400 Direct3D11 vs_5_0 ps_5_0), or similar", "Firefox/159", "low", false],
  ["ANGLE (Adreno), or similar", "", "low", false],
  ["WebKit WebGL", "", "low", false],
  ["Unknown", "", "low", false],
  ["Intel HD Graphics 6000", "", "low", false],
  ["Intel(R) Iris(R) Xe Graphics", "", "medium", false],
  ["Apple M4", "", "medium", false],
  ["Mozilla", "Mozilla/5.0 (iPhone)", "potato", false],
  ["Apple GPU", "Macintosh; Mobile/ Safari", "potato", false],
  ["Radeon RX 560", "", "medium", false],
  ["NVIDIA GeForce", "", "medium", false],
  ["Mali-G78", "", "potato", false],
  ["Adreno (TM) 640", "", "potato", false],
  ["PowerVR", "", "potato", false],
  ["ANGLE (SwiftShader)", "", "potato", true],
  ["llvmpipe (LLVM)", "", "potato", true],
  ["Microsoft Basic Render Driver", "", "potato", true],
])("starts %s on the expected tier", (renderer, browser, preset, software) => {
  expect(guessQuality(renderer, browser)).toEqual({ preset, software });
});

const pixels = 1920 * 1080;
type SyncCosts = Partial<Record<LightingPreset, readonly [rcMs: number, frameMs: number]>>;

class SyncReplay {
  private time = 0;
  constructor(public preset: LightingPreset, private readonly costs: SyncCosts, private readonly highSetupMs = 0) {}

  now(): number { return this.time; }

  configure(preset: LightingPreset): boolean {
    if (preset === "high") this.time += this.highSetupMs;
    this.preset = preset;
    return true;
  }

  render(): void {
    const cost = this.costs[this.preset];
    if (!cost) throw new Error(`No render timing for ${this.preset}`);
    this.time += cost[1];
  }

  measureBatch(_frame: RenderFrame, rcOnly: boolean, repetitions: number): number {
    const ms = this.costs[this.preset]![rcOnly ? 0 : 1];
    this.time += ms * repetitions;
    return ms;
  }

  validateTimers(_frame: RenderFrame, repetitions: number, measuredMs: number): void {
    this.time += measuredMs * repetitions;
  }
}

function calibrate(initial: LightingPreset, costs: SyncCosts, highSetupMs = 0) {
  const replay = new SyncReplay(initial, costs, highSetupMs);
  const calibrator = new QualityCalibrator(replay, replay, () => pixels, (preset) => replay.configure(preset));
  const result = calibrator.run(new RenderFrame(0, 0), initial, pixels, true);
  expect(replay.preset).toBe(result.preset);
  expect(replay.now()).toBeLessThan(500);
  return result;
}

const recorded: { gpu: string; initial: LightingPreset; costs: SyncCosts; selected: LightingPreset }[] = [
  // Medium timings on the two fast GPUs are model estimates. High timings are recorded.
  { gpu: "M4 Pro", initial: "medium", costs: { medium: [1.62, 2.17], high: [3.35, 3.8] }, selected: "high" },
  { gpu: "GTX 1080 Ti", initial: "medium", costs: { medium: [1.18, 1.46], high: [4.17, 4.45] }, selected: "high" },
  // High on UHD 730 is a model estimate. The Low and Medium timings are recorded.
  { gpu: "UHD 730", initial: "low", costs: { low: [2.8, 4.65], medium: [6.05, 7.9], high: [21.35, 23.2] }, selected: "medium" },
  { gpu: "HD 620 Firefox", initial: "low", costs: { low: [8.5, 13], medium: [16.25, 21.75] }, selected: "low" },
  { gpu: "HD 620 Firefox from Potato", initial: "potato", costs: {
    potato: [5, 8.75], low: [8.5, 13], medium: [16.25, 21.75],
  }, selected: "low" },
];

test.each(recorded)("calibrates $gpu to $selected and keeps each sync measurement", ({ initial, costs, selected }) => {
  const result = calibrate(initial, costs);
  expect(result.preset).toBe(selected);
  expect(result.samples).toEqual(Object.fromEntries(Object.entries(costs).map(([preset, [rcMs, frameMs]]) => [
    preset, { preset, rcMs, frameMs, pixels },
  ])));
});

test("uses the direct High measurement when its forecast is above the selection budget but within the probe limit", () => {
  const medium: CalibrationSample = { preset: "medium", rcMs: 5.4, frameMs: 5.8, pixels };
  expect(predictedFrame(medium, "high", pixels)).toBeGreaterThan(PROMOTION_BUDGET_MS);
  expect(calibrate("medium", { medium: [5.4, 5.8], high: [3.35, 3.8] }).preset).toBe("high");
  const slow = calibrate("medium", { medium: [5.4, 5.8], high: [15, 16] });
  expect(slow.preset).toBe("medium");
  expect(slow.samples.high?.frameMs).toBe(16);
});

test("keeps Medium when setting up High consumes the remaining measurement time", () => {
  const result = calibrate("medium", { medium: [3.2, 3.6] }, 480);
  expect(result.preset).toBe("medium");
  expect(result.samples.high).toBeUndefined();
});

test("restores the measured Medium if rendering High fails", () => {
  const replay = new SyncReplay("medium", { medium: [3.2, 3.6] });
  const calibrator = new QualityCalibrator(replay, replay, () => pixels, (preset) => replay.configure(preset));
  expect(() => calibrator.run(new RenderFrame(0, 0), "medium", pixels, true)).toThrow("No render timing for high");
  expect(replay.preset).toBe("medium");
});

test("fits both UHD 730 Medium sparsings and leaves a conservative High forecast", () => {
  const low: CalibrationSample = { preset: "low", rcMs: 2.8, frameMs: 4.65, pixels };
  const oldMedium = rcWork({ ...LIGHTING_PRESETS.medium, baseSpacing: 2 });
  expect(rcWork(LIGHTING_PRESETS.low)).toBeCloseTo(2.8);
  expect(oldMedium).toBeCloseTo(9.28, 1);
  expect(predictedFrame(low, "medium", pixels)).toBeCloseTo(7.9);
  const medium: CalibrationSample = { preset: "medium", rcMs: 6.05, frameMs: 7.9, pixels };
  expect(predictedFrame(medium, "high", pixels)).toBeCloseTo(23.2, 1);
});

test("scales the Medium forecast from the measured HD 620 Low frame and RC cost", () => {
  const low: CalibrationSample = { preset: "low", rcMs: 8.5, frameMs: 13, pixels };
  expect(predictedFrame(low, "medium", pixels)).toBeCloseTo(22.9, 1);
});

test("scales the post pass by backbuffer area while keeping the scene, lighting and RC work fixed", () => {
  const low: CalibrationSample = { preset: "low", rcMs: 2.8, frameMs: 4.65, pixels: 1920 * 1080 };
  const insideLightingGrid = 1.21 + 0.01 + 0.56;
  const outputRatio = (insideLightingGrid + 0.25) / (insideLightingGrid + 1);
  expect(predictedFrame(low, "low", 960 * 540)).toBeCloseTo(2.8 + (4.65 - 2.8) * outputRatio);
});

test("classifies timers above or below a factor of two against sync regardless of refresh timing", () => {
  expect(classifyTimers(30, 1.7)).toBe("unreliable");
  expect(classifyTimers(1, 2.01)).toBe("unreliable");
  expect(classifyTimers(3.4, 1.7)).toBe("reliable");
  expect(classifyTimers(0.85, 1.7)).toBe("reliable");
  expect(classifyTimers(null, 1.7)).toBe("unverified");
  expect(classifyTimers(0, 0)).toBe("unverified");
});

test("caps high at DPR 2 and caps other tiers by area before halving DPR", () => {
  expect(canvasResolution(1920, 1080, 3, "high", false)).toEqual({ width: 3840, height: 2160, dpr: 2 });
  for (const preset of ["medium", "low", "potato"] as const) {
    const full = canvasResolution(1920, 1080, 3, preset, false);
    expect(full.width * full.height).toBeLessThanOrEqual(2_100_000);
    const half = canvasResolution(1920, 1080, 3, preset, true);
    expect(half.dpr).toBe(full.dpr / 2);
  }
});
