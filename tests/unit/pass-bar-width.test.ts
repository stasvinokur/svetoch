import { expect, test } from "vitest";
import { passBarWidth } from "@ui/xray/pass-bar-width";

test("scales each pass proportionally to the largest measured value", () => {
  expect(passBarWidth(2, 2)).toBe(100);
  expect(passBarWidth(0.5, 2)).toBe(25);
  expect(passBarWidth(0.004, 2)).toBe(0.2);
  expect(passBarWidth(20, 2)).toBe(100);
});

test("does not draw unmeasured, invalid or zero timings", () => {
  for (const time of [null, 0, -1, NaN, Infinity]) expect(passBarWidth(time, 2)).toBe(0);
  for (const maximum of [0, -1, NaN, Infinity]) expect(passBarWidth(1, maximum)).toBe(0);
});
