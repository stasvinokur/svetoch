import { expect, test } from "vitest";
import { PercentileWindow } from "@app/engine/percentile-window";
import { choosePreset, classifyTimers, guessQuality, type CalibrationSample } from "@app/engine/quality-calibration";
import { canvasResolution } from "@infra/browser/canvas-resolution";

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

test("selects the highest tier predicted to fit in 9 ms and considers measured candidates first", () => {
  const pixels = () => 2_073_600;
  const medium: CalibrationSample = { preset: "medium", rcMs: 3, frameMs: 5, pixels: pixels() };
  const fast = { ...medium, rcMs: 1, frameMs: 2 };
  const slow = { ...medium, rcMs: 8, frameMs: 11 };
  expect(choosePreset([medium], pixels)).toBe("medium");
  expect(choosePreset([fast], pixels)).toBe("high");
  expect(choosePreset([slow], pixels)).toBe("low");
  expect(choosePreset([fast, { ...fast, preset: "high", frameMs: 10 }], pixels)).toBe("medium");
  expect(choosePreset([{ ...medium, frameMs: 30 }], pixels)).toBe("potato");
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
