import { expect, test } from "vitest";
import { RenderFrame } from "@app/dto/render-frame";
import type { LightingPreset } from "@domain/engine/lighting/cascade-config";
import { QualityCalibrator } from "@infra/webgl2/rc/quality-calibrator";

function calibrate(
  initial: LightingPreset, timings: Partial<Record<LightingPreset, number[]>>, unitCost = 1, select = true,
) {
  let active = initial;
  let now = 0;
  let validated: LightingPreset | null = null;
  const batches: number[] = [];
  const frame = new RenderFrame(0, 0);
  const calibrator = new QualityCalibrator({
    render() {},
    measureBatch(_frame, rcOnly, repetitions) {
      now += unitCost * repetitions;
      if (rcOnly) return 2;
      batches.push(repetitions);
      return timings[active]?.shift() ?? NaN;
    },
    validateTimers() { validated = active; },
  }, { now: () => now }, () => 100, (preset) => {
    active = preset;
    return true;
  });
  const result = calibrator.run(frame, initial, 100, select);
  return { result, active, batches, validated };
}

test("retries a zero result with more repetitions and selects the measured preset", () => {
  const { result, active, batches, validated } = calibrate("high", { high: [0, 5] });
  expect(batches).toEqual([2, 4]);
  expect(result).toMatchObject({ preset: "high", samples: { high: { frameMs: 5, rcMs: 2 } } });
  expect(active).toBe("high");
  expect(validated).toBe("high");
});

test("continues down when predictions are missing or consecutive tiers have invalid samples", () => {
  const { result, active } = calibrate("high", {
    high: [0, Infinity], medium: [NaN, 0], low: [7],
  });
  expect(active).toBe("low");
  expect(result.preset).toBe("low");
  expect(Object.keys(result.samples)).toEqual(["low"]);
});

test("uses Potato as the fallback without returning it for caching when there is no measurement", () => {
  const { result, active, validated } = calibrate("medium", {});
  expect(active).toBe("potato");
  expect(result).toEqual({ preset: null, samples: {} });
  expect(validated).toBeNull();
});

test("returns a fallback for caching after a finite measurement even if it exceeds budget", () => {
  const { result } = calibrate("low", { low: [15], potato: [10] });
  expect(result.preset).toBe("potato");
  expect(result.samples.potato?.frameMs).toBe(10);
});

test("does not retry or start another measurement after the deadline", () => {
  const { result, batches } = calibrate("medium", { medium: [0, 4] }, 250);
  expect(batches).toEqual([2]);
  expect(result).toEqual({ preset: null, samples: {} });
});

test("validates timing without selecting or caching when using a previously selected preset", () => {
  const { result, active, validated } = calibrate("medium", { medium: [5] }, 1, false);
  expect(result.preset).toBeNull();
  expect(result.samples.medium?.frameMs).toBe(5);
  expect(active).toBe("medium");
  expect(validated).toBe("medium");
});
