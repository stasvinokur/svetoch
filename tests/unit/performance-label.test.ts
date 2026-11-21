import { expect, test } from "vitest";
import { formatPerformance, fpsFromCadence } from "@ui/hud/performance-label";

test("the HUD shows the active preset, format and measured frame rate", () => {
  expect(formatPerformance("high", "RGBA16F", fpsFromCadence(1000 / 120))).toBe("High · RGBA16F · 120 FPS");
  expect(formatPerformance("medium", "RGBA8", fpsFromCadence(16.6))).toBe("Med · RGBA8 · 60 FPS");
  expect(formatPerformance("potato", "RGBA8", fpsFromCadence(1000 / 30))).toBe("Potato · RGBA8 · 30 FPS");
});

test("unknown format and cadence are shown as missing values", () => {
  expect(formatPerformance("low", null, fpsFromCadence(null))).toBe("Low · — · — FPS");
  expect(fpsFromCadence(0)).toBeNull();
  expect(fpsFromCadence(Infinity)).toBeNull();
});
