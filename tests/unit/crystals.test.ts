import { expect, test } from "vitest";
import { Crystals, CRYSTAL_VOICES, crystalStrikeCharge, selectCrystalVoices } from "@domain/game/crystals";
import { FIXED_STEP_SECONDS as dt } from "@domain/engine/sim/fixed-step";

function setup() {
  const color = { r: 0, g: 1, b: 1 };
  const crystals = new Crystals([{ x: 24, y: 28, radius: 5, color }]);
  const light = new Float32Array(1);
  function play(recording: readonly (readonly [ticks: number, brightness: number])[]): void {
    for (const [ticks, brightness] of recording) {
      light[0] = brightness;
      for (let i = 0; i < ticks; i++) crystals.step(dt, light);
    }
  }
  return { crystals, play };
}

test("a recorded light sequence charges in 0.45 s and holds before releasing", () => {
  const { crystals, play } = setup();
  play([[90, 0.024], [60, 0.047]]);
  expect(crystals.charge[0]).toBe(0);

  play([[10, 1.4]]);
  expect(crystals.charge[0]).toBeCloseTo(10 / 27, 5);
  play([[10, 0.92], [8, 0.82]]);
  expect(crystals.charge[0]).toBe(1);

  play([[50, 0.36], [40, 0.11], [120, 0.018]]);
  expect(crystals.charge[0]).toBe(1);
  play([[76, 0]]);
  expect(crystals.charge[0]).toBeCloseTo(0.58, 2);
  play([[120, 0]]);
  expect(crystals.charge[0]).toBe(0);
  expect(crystals.activeCount).toBe(0);
});

test.each([[0, 0.85], [0.4, 0.85], [0.95, 0.95], [1, 1]])(
  "E raises charge from %f to %f",
  (charge, expected) => expect(crystalStrikeCharge(charge)).toBe(expected),
);

test("E measures the distance to the closest point of the hitbox", () => {
  const { crystals } = setup();
  const player = { x: 4, y: 35, halfWidth: 3, height: 14 };
  expect(crystals.interact(player)).toBe(-1);
  expect(crystals.interact({ ...player, x: 5 })).toBe(0);
  expect(crystals.interact({ ...player, x: 24, y: 12 })).toBe(0);
  expect(crystals.interact({ ...player, x: 9, y: 15 })).toBe(-1);

  const [first] = crystals.entities;
  const cluster = new Crystals([{ ...first, x: 30 }, first, { ...first }]);
  expect(cluster.interact(player)).toBe(-1);
  expect(cluster.interact({ ...player, x: 15 })).toBe(1);
  expect(cluster.charge[0]).toBe(0);
  expect(cluster.charge[2]).toBe(0);
});

const nearbyPlayer = { x: 21, y: 35, halfWidth: 3, height: 14 };

test("E sustains a dark crystal at 85% for 1.6 s, then releases it at the normal rate", () => {
  const { crystals, play } = setup();
  expect(crystals.interact(nearbyPlayer)).toBe(0);
  expect(crystals.charge[0]).toBeCloseTo(0.85);
  play([[1, 0]]);
  expect(crystals.strength[0]).toBe(1);
  play([[95, 0]]);
  expect(crystals.strength[0]).toBeCloseTo(0.85);
  play([[60, 0]]);
  expect(crystals.strength[0]).toBeCloseTo(0.85 - 1 / 2.8);
  play([[84, 0]]);
  expect(crystals.strength[0]).toBe(0);
  expect(crystals.activeCount).toBe(0);
});

test("another strike refreshes the glow and reset removes it", () => {
  const { crystals, play } = setup();
  crystals.interact(nearbyPlayer);
  play([[90, 0]]);
  crystals.interact(nearbyPlayer);
  play([[90, 0]]);
  expect(crystals.strength[0]).toBeCloseTo(0.85);
  play([[30, 0]]);
  expect(crystals.strength[0]).toBeLessThan(0.8);
  crystals.reset();
  play([[1, 0]]);
  expect(crystals.strength[0]).toBe(0);
  expect(crystals.charge[0]).toBe(0);
});

test("striking a crystal in full light preserves its charge and longer hold", () => {
  const { crystals, play } = setup();
  play([[30, 1]]);
  expect(crystals.charge[0]).toBe(1);
  crystals.interact(nearbyPlayer);
  play([[1, 0]]);
  expect(crystals.strength[0]).toBe(1);
  play([[119, 0]]);
  expect(crystals.charge[0]).toBe(1);
  expect(crystals.strength[0]).toBe(1);
});

test("singing selects the three loudest nearby crystals in stable order and drops silent voices", () => {
  const strengths = Float32Array.of(0.4, 0.7, 0.8, 0.7, 1, 0, 0.7);
  const x = Float32Array.of(0, 0, 120, 0, 175, 0, 0);
  const y = new Float32Array(x.length);
  const ids = new Int16Array(CRYSTAL_VOICES);
  const levels = new Float32Array(CRYSTAL_VOICES);
  selectCrystalVoices(strengths, x, y, 0, 0, ids, levels);
  expect([...ids]).toEqual([1, 3, 6]);
  expect(levels[2]).toBeCloseTo(0.7);
  strengths.fill(0, 3);
  selectCrystalVoices(strengths, x, y, 0, 0, ids, levels);
  expect([...ids]).toEqual([1, 0, 2]);
  expect(levels[2]).toBeCloseTo(0.16);
  strengths.fill(0);
  selectCrystalVoices(strengths, x, y, 0, 0, ids, levels);
  expect([...ids]).toEqual([-1, -1, -1]);
  expect([...levels]).toEqual([0, 0, 0]);
});
