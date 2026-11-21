import { expect, test } from "vitest";
import { guessQuality } from "@app/engine/quality-calibration";
import { isSlowOnPotato, usesTouchControls } from "@app/engine/touch-policy";

test.each([
  [false, true, false, false],
  [false, false, false, false],
  [true, false, false, true],
  [true, true, false, false],
  [true, true, true, true],
  [false, true, true, true],
])("coarse=%s fine=%s touch=%s yields %s", (coarse, fine, sawTouch, expected) => {
  expect(usesTouchControls(coarse, fine, sawTouch)).toBe(expected);
});

test("starts at a low tier on touch devices even with a generic GPU name", () => {
  expect(guessQuality("WebKit WebGL", "generic", true).preset).toBe("low");
  expect(guessQuality("WebKit WebGL", "Android", true).preset).toBe("potato");
  expect(guessQuality("Adreno", "generic", true).preset).toBe("potato");
  expect(guessQuality("WebKit WebGL", "generic").preset).toBe("medium");
});

test("identifies slow measured cadence only on Potato", () => {
  expect(isSlowOnPotato("potato", 1000 / 30)).toBe(false);
  expect(isSlowOnPotato("potato", 35)).toBe(false);
  expect(isSlowOnPotato("potato", 40)).toBe(true);
  expect(isSlowOnPotato("low", 60)).toBe(false);
  expect(isSlowOnPotato("potato", null)).toBe(false);
  expect(isSlowOnPotato("potato", Infinity)).toBe(false);
});
