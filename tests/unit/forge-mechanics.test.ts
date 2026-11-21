import { expect, test } from "vitest";
import { PixelWorld } from "@domain/engine/world/pixel-world";
import { LAVA_WAVE_HEIGHT, LavaSurface, lavaSurfaceOffset } from "@domain/game/lava";
import { Pendulums } from "@domain/game/pendulum";
import { Player } from "@domain/game/player";
import { Sparks, SPARK_LIMIT, SPARK_RADIUS } from "@domain/game/sparks";
import { touchesLava, ZoneProgress } from "@domain/game/zone-progress";
import { config, terrainFixture, zoneFixture } from "./zone-helpers";

test("lava waves repeat at the same time and only repaint the narrow surface strip", () => {
  const material = 5;
  const width = 96;
  const pool = { x: 8, y: 28, width: 80, height: 12 };
  const world = new PixelWorld(width, 48);
  const fresh = new PixelWorld(width, 48);
  for (const map of [world, fresh]) {
    map.fillRect(pool.x, pool.y, pool.width, pool.height, material);
    map.fillRect(34, 24, 2, 8, 1);
    map.clearDirty();
  }
  const surface = new LavaSurface(pool, material);
  const reference = new LavaSurface(pool, material);
  let differs = false;
  for (let x = 8; x < 88; x++) {
    const first = lavaSurfaceOffset(x, 0.75);
    expect(lavaSurfaceOffset(x, 0.75)).toBe(first);
    expect(Math.abs(first)).toBeLessThanOrEqual(LAVA_WAVE_HEIGHT);
    differs ||= first !== lavaSurfaceOffset(x, 1.25);
  }
  expect(differs).toBe(true);
  surface.step(world, 1.25, 0, width);
  surface.step(world, 0.75, 0, width);
  reference.step(fresh, 0.75, 0, width);
  expect(world.pixels).toEqual(fresh.pixels);
  expect(world.pixels[30 * width + 34]).toBe(1);
  expect(world.pixels[38 * width + 34]).toBe(material);
  expect(world.dirty?.top).toBeGreaterThanOrEqual(pool.y - LAVA_WAVE_HEIGHT);
  expect(world.dirty?.bottom).toBeLessThanOrEqual(pool.y + LAVA_WAVE_HEIGHT);
  expect(world.dirty?.left).toBeGreaterThanOrEqual(pool.x);
  expect(world.dirty?.right).toBeLessThanOrEqual(pool.x + pool.width);
});

test("hammer restores the materials behind its previous position and preserves solid pixels", () => {
  const world = new PixelWorld(144, 112);
  const blank = { r: 0, g: 0, b: 0 };
  const air = { albedo: blank, emissive: blank, solid: false, occluder: false, bounce: 0 };
  const materials = [air, { ...air, solid: true }, air, { ...air, occluder: true }];
  const motion = new Pendulums([{ x: 65, y: 12, length: 64, amplitude: 50, period: 4 }],
    world, materials, 3, -1);
  world.fillRect(62, 76, 1, 1, 1);
  world.fillRect(65, 76, 1, 1, 2);
  const background = world.pixels.slice();
  motion.step(0, 0, world.width);

  expect(world.pixels[76 * world.width + 65]).toBe(3);
  expect(world.pixels[76 * world.width + 62]).toBe(1);
  motion.step(1, 0, world.width);
  expect(world.pixels[76 * world.width + 65]).toBe(2);
  expect(world.pixels[53 * world.width + 114]).toBe(3);

  motion.step(1, 150, 200);
  expect(world.pixels).toEqual(background);
});

test("sparks accelerate, bounce off the floor, expire, and reuse at most 48 slots", () => {
  const { terrain, world } = terrainFixture();
  world.fillRect(0, 80, world.width, 40, 1);
  const sparks = new Sparks(terrain);
  const origin = { x: 120, y: 71 };
  expect(sparks.burst(origin)).toBe(true);
  expect(sparks.burst(origin)).toBe(false);
  expect(sparks.count).toBe(SPARK_LIMIT);

  const initialVy = sparks.vy[0];
  sparks.step(1 / 60);
  expect(sparks.vy[0]).toBeGreaterThan(initialVy);
  expect(sparks.y[0]).toBeLessThan(origin.y - 3);
  let bounced = false;
  for (let i = 0; i < 60; i++) {
    const falling = sparks.vy[0] > 0;
    sparks.step(1 / 60);
    bounced ||= falling && sparks.vy[0] < 0;
    expect(sparks.y[0] + SPARK_RADIUS).toBeLessThanOrEqual(80);
  }
  expect(bounced).toBe(true);
  expect(sparks.count).toBe(48);
  for (let i = 0; i < 59; i++) sparks.step(1 / 60);
  expect(sparks.count).toBe(0);
  expect(sparks.remaining.every((life) => life === 0)).toBe(true);
  sparks.burst(origin);
  expect(sparks.count).toBe(48);
});

test("touching lava at the edge of the player's hitbox respawns at the last checkpoint", () => {
  const { terrain, world } = terrainFixture();
  const zone = zoneFixture();
  const player = new Player(config, zone.spawn, terrain, 4);
  const progress = new ZoneProgress(zone);
  const lava = 5;
  player.reset(zone.checkpoints[0]);
  expect(progress.update(player, false)).toBe(false);
  player.reset({ x: 140, y: 88 });
  world.fillRect(142, 83, 2, 3, lava);

  expect(player.blocked(player.x, player.y)).toBe(false);
  expect(touchesLava(player, terrain, lava)).toBe(true);
  expect(progress.update(player, true, touchesLava(player, terrain, lava))).toBe(true);
  expect(player.x).toBe(zone.checkpoints[0].x);
  expect(player.y).toBe(zone.checkpoints[0].y);
  expect(progress.finished).toBe(false);
  expect(progress.respawns).toBe(1);
  expect(touchesLava(player, terrain, lava)).toBe(false);
});
