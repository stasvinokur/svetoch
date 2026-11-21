import { expect, test } from "vitest";
import { PixelWorld } from "@domain/engine/world/pixel-world";

test("paints and erases a circular brush, tracking only modified pixels", () => {
  const world = new PixelWorld(8, 6);
  expect(world.dirty).toBeNull();
  world.paint(3.5, 3.5, 1.1, 4);
  expect(world.dirty).toEqual({ left: 2, top: 2, right: 5, bottom: 5 });
  expect(world.pixels[3 * 8 + 3]).toBe(4);
  expect(world.pixels[2 * 8 + 2]).toBe(0);
  world.clearDirty();
  world.paint(3.5, 3.5, 1.1, 4);
  expect(world.dirty).toBeNull();
  world.erase(3.5, 3.5, 0.6);
  expect(world.dirty).toEqual({ left: 3, top: 3, right: 4, bottom: 4 });
  expect(world.pixels[3 * 8 + 3]).toBe(0);
  expect(world.pixels[3 * 8 + 2]).toBe(4);
});

test("clips the brush and unions edits until upload", () => {
  const world = new PixelWorld(8, 6);
  world.paint(-20, -20, 2, 2);
  expect(world.dirty).toBeNull();
  world.paint(0, 0, 2, 2);
  expect(world.dirty).toEqual({ left: 0, top: 0, right: 2, bottom: 2 });
  world.paint(8, 6, 2, 3);
  expect(world.dirty).toEqual({ left: 0, top: 0, right: 8, bottom: 6 });
  expect(world.pixels[0]).toBe(2);
  expect(world.pixels[7]).toBe(0);
  expect(world.pixels[world.pixels.length - 1]).toBe(3);
});

test("a drag paints a continuous stroke between input samples", () => {
  const world = new PixelWorld(11, 8);
  world.stroke(-2, 2.5, 7.5, 2.5, 1, 1);
  expect(world.pixels.slice(22, 33)).toEqual(new Uint8Array([1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0]));
  expect(world.dirty).toEqual({ left: 0, top: 1, right: 9, bottom: 4 });
});
