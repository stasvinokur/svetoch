import { expect, test } from "vitest";
import { hsv, kelvin, linearToSrgb, srgbToLinear } from "@domain/engine/lighting/color";

test("uses the sRGB toe and power curve and round-trips display values", () => {
  expect(srgbToLinear(0.02)).toBeCloseTo(0.02 / 12.92, 10);
  expect(srgbToLinear(0.5)).toBeCloseTo(0.21404114, 8);
  for (const value of [0, 0.01, 0.04045, 0.25, 0.8, 1]) {
    expect(linearToSrgb(srgbToLinear(value))).toBeCloseTo(value, 7);
  }
});

test("HSV wraps hue and converts the result to linear RGB", () => {
  expect(hsv(360, 1, 1)).toEqual({ r: 1, g: 0, b: 0 });
  expect(hsv(-120, 1, 1)).toEqual({ r: 0, g: 0, b: 1 });
  expect(hsv(180, 1, 1)).toEqual({ r: 0, g: 1, b: 1 });
  expect(hsv(30, 1, 1)).toEqual({ r: 1, g: srgbToLinear(0.5), b: 0 });
  const gray = srgbToLinear(0.5);
  expect(hsv(120, 0, 0.5)).toEqual({ r: gray, g: gray, b: gray });
});

test("Kelvin spans warm, daylight and cool colors with bounded channels", () => {
  expect(kelvin(1000)).toMatchObject({ r: 1, b: 0 });
  expect(kelvin(600)).toEqual(kelvin(1000));
  const day = kelvin(6500);
  expect(day.g).toBeGreaterThan(0.9);
  expect(day.b).toBeGreaterThan(0.9);
  const cool = kelvin(40000);
  expect(cool.b).toBe(1);
  expect(cool.r).toBeLessThan(cool.g);
  expect(kelvin(50000)).toEqual(cool);
});
