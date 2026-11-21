import { expect, test } from "vitest";
import { CascadeConfig, LIGHTING_PRESETS, type LightingPreset } from "@domain/engine/lighting/cascade-config";
import { LIGHTING_HEIGHT, LIGHTING_WIDTH } from "@domain/engine/world/camera";

const cases: [LightingPreset, number[], number[], number, number, number, number, number?][] = [
  ["high", [0, 1, 5, 21, 85, 341], [1, 2, 4, 8, 16, 32], 1536, 960, 1, 1],
  ["medium", [0, 4, 20, 84, 340], [4, 8, 16, 32, 64], 384, 240, 1, 1, 256],
  ["low", [0, 4, 20, 84], [4, 8, 16, 32], 384, 240, 2, 1],
  ["potato", [0, 4, 20, 84], [4, 8, 16, 32], 384, 240, 2, 4],
];

test.each(cases)("%s computes contiguous ray intervals and direction-first atlases", (name, starts, spacings, w, h, jfa, period, lastHeight = h) => {
  const preset = LIGHTING_PRESETS[name];
  const config = new CascadeConfig(preset.baseSpacing, preset.count, LIGHTING_WIDTH, LIGHTING_HEIGHT);
  expect(config.levels.map(({ start }) => start)).toEqual(starts);
  expect(config.levels.map(({ end }) => end)).toEqual([...starts.slice(1), Math.hypot(768, 480) + 1]);
  expect(config.levels.map(({ spacing }) => spacing)).toEqual(spacings);
  expect(preset.jfaScale).toBe(jfa);
  expect(preset.upperPeriod).toBe(period);
  expect(config.capacity).toBe(w * (h * (starts.length - 1) + lastHeight));

  for (const [index, level] of config.levels.entries()) {
    const height = index === starts.length - 1 ? lastHeight : h;
    expect(level.rays).toBe(4 ** (index + 1));
    expect(level.raySide).toBe(2 ** (index + 1));
    expect(level.columns).toBe(w / level.raySide);
    expect(level.rows).toBe(height / level.raySide);
    expect([level.traceWidth, level.traceHeight]).toEqual([w, height]);
    expect([level.mergeWidth, level.mergeHeight]).toEqual([w / 2, height / 2]);
    expect(level.capacity).toBe(w * height);
  }
});

test("rounds partial probe blocks up and preserves a nonempty outer interval", () => {
  const config = new CascadeConfig(4, 3, 11, 7);
  expect(config.levels[0]).toMatchObject({
    columns: 3, rows: 2, raySide: 2, traceWidth: 6, traceHeight: 4, mergeWidth: 3, mergeHeight: 2,
  });
  expect(config.levels[2]).toMatchObject({ columns: 1, rows: 1, start: 20, end: 21 });
});
