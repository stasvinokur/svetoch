import { expect, test } from "vitest";
import { Rng } from "@domain/engine/sim/rng";

test("replays the same sequence for a seed and produces values in [0, 1)", () => {
  const first = new Rng(0);
  const second = new Rng(0);
  const different = new Rng(1);
  const sequence: number[] = [];
  const otherSequence: number[] = [];

  for (let index = 0; index < 32; index++) {
    const value = first.next();
    expect(value).toBe(second.next());
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
    sequence.push(value);
    otherSequence.push(different.next());
  }
  expect(sequence).not.toEqual(otherSequence);
  expect(new Set(sequence).size).toBe(32);
});
