import { expect, test } from "vitest";
import { FIXED_STEP_SECONDS, FixedStep } from "@domain/engine/sim/fixed-step";

test("produces deterministic step counts and interpolation for the same frame deltas", () => {
  const first = new FixedStep();
  const second = new FixedStep();
  const frameSteps = [0.25, 0.75, 2.5, 10.75, 0.5];
  const expectedCounts = [0, 1, 2, 5, 0];
  const expectedAlphas = [0.25, 0, 0.5, 0, 0.5];

  for (let index = 0; index < frameSteps.length; index++) {
    const dt = frameSteps[index] * FIXED_STEP_SECONDS;
    expect(first.advance(dt)).toBe(expectedCounts[index]);
    expect(second.advance(dt)).toBe(expectedCounts[index]);
    expect(first.alpha).toBe(second.alpha);
    expect(first.alpha).toBeCloseTo(expectedAlphas[index]);
  }
});

test("runs at most five steps and discards the entire remainder at the limit", () => {
  const step = new FixedStep();

  expect(step.advance(5.75 * FIXED_STEP_SECONDS)).toBe(5);
  expect(step.alpha).toBe(0);
  expect(step.advance(0.5 * FIXED_STEP_SECONDS)).toBe(0);
  expect(step.alpha).toBeCloseTo(0.5);
});

test("clamps the real delta to 250 ms before applying the time scale", () => {
  const step = new FixedStep();
  step.timeScale = 0.1;

  expect(step.advance(2)).toBe(1);
  expect(step.alpha).toBeCloseTo(0.5);
});

test("supports slowing down, speeding up and freezing simulation time", () => {
  const step = new FixedStep();
  step.timeScale = 0.5;
  expect(step.advance(FIXED_STEP_SECONDS)).toBe(0);
  expect(step.alpha).toBeCloseTo(0.5);

  step.timeScale = 0;
  expect(step.advance(1)).toBe(0);
  expect(step.alpha).toBeCloseTo(0.5);

  step.timeScale = 2;
  expect(step.advance(FIXED_STEP_SECONDS)).toBe(2);
  expect(step.alpha).toBeCloseTo(0.5);
});

test("reset clears the remainder and preserves the time scale", () => {
  const step = new FixedStep();
  step.timeScale = 0.5;
  step.advance(FIXED_STEP_SECONDS);
  step.reset();

  expect(step.alpha).toBe(0);
  expect(step.advance(FIXED_STEP_SECONDS)).toBe(0);
  expect(step.alpha).toBeCloseTo(0.5);
});
