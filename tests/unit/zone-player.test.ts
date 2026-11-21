import { expect, test } from "vitest";
import { FIXED_STEP_SECONDS as dt } from "@domain/engine/sim/fixed-step";
import { Player } from "@domain/game/player";
import { ZoneProgress } from "@domain/game/zone-progress";
import { config, terrainFixture, zoneFixture } from "./zone-helpers";

function advance(player: Player, ticks: number, dir = 0, held = false): void {
  for (let i = 0; i < ticks; i++) player.step(dt, dir, held, false);
}

test("the full jump matches the height and range used by the baker", () => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, 80, 240, 40, 1);
  const player = new Player(config, { x: 20, y: 80 }, terrain, water);
  player.step(dt, 1, true, true);
  let top = player.y;
  for (let tick = 0; tick < 120 && !player.grounded; tick++) {
    advance(player, 1, 1, true);
    top = Math.min(top, player.y);
  }
  expect(80 - top).toBeCloseTo(26, 1);
  expect(player.grounded).toBe(true);
  expect(Math.abs(player.x - 20 - 64)).toBeLessThanOrEqual(config.run_speed * 8 * dt);
  const landedX = player.x;
  advance(player, 10);
  expect(player.x).toBe(landedX);
});

test("allows a late jump off the edge and expires coyote time", () => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, 80, 42, 40, 1);
  const player = new Player(config, { x: 43, y: 80 }, terrain, water);
  advance(player, 7, 1);
  expect(player.grounded).toBe(false);
  player.step(dt, 1, true, true);
  expect(player.velocityY).toBeLessThan(0);
  player.reset({ x: 43, y: 80 });
  advance(player, 15, 1);
  player.step(dt, 1, true, true);
  expect(player.velocityY).toBeGreaterThan(0);
});

test("buffers a jump just before landing and consumes it once", () => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, 80, 240, 40, 1);
  const player = new Player(config, { x: 20, y: 79 }, terrain, water);
  player.velocityY = 34;
  player.step(dt, 0, true, true);
  advance(player, 3, 0, true);
  expect(player.velocityY).toBeLessThan(0);
  advance(player, 100, 0, true);
  expect(player.grounded).toBe(true);
});

test("releasing jump early reduces the apex", () => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, 80, 240, 40, 1);
  const small = new Player(config, { x: 20, y: 80 }, terrain, water);
  const large = new Player(config, { x: 20, y: 80 }, terrain, water);
  small.step(dt, 0, true, true);
  large.step(dt, 0, true, true);
  advance(small, 20);
  advance(large, 20, 0, true);
  expect(small.y - large.y).toBeGreaterThan(10);
});

test("steps up two pixels, stops at a wall, and hits a ceiling", () => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, 80, 240, 40, 1);
  world.fillRect(28, 78, 25, 2, 1);
  world.fillRect(53, 36, 8, 44, 1);
  world.fillRect(0, 48, 53, 8, 1);
  const player = new Player(config, { x: 20, y: 80 }, terrain, water);
  advance(player, 30, 1);
  expect(player.y).toBe(78);
  advance(player, 30, 1);
  expect(player.x).toBe(50);
  player.step(dt, 1, true, true);
  advance(player, 19, 1, true);
  expect(player.x).toBe(50);
  expect(player.y).toBeGreaterThanOrEqual(70);
  expect(player.velocityY).toBeGreaterThanOrEqual(0);
});

test("liquid slows movement and supports a swimming jump above the surface", () => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, 80, 240, 40, 1);
  world.fillRect(40, 65, 200, 15, water);
  const player = new Player(config, { x: 60, y: 80 }, terrain, water);
  advance(player, 30, 1);
  expect(player.x - 60).toBeCloseTo(44 * 0.5 * 0.58);
  player.step(dt, 1, true, true);
  advance(player, 24, 1, true);
  expect(player.y).toBeLessThan(65);
});

test("touching a checkpoint updates the immediate respawn, and E completes only at the exit", () => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, 80, 130, 40, 1);
  const zone = zoneFixture();
  const player = new Player(config, zone.spawn, terrain, water);
  const progress = new ZoneProgress(zone);
  expect(progress.update(player, true)).toBe(false);
  expect(progress.finished).toBe(false);
  advance(player, 90, 1);
  progress.update(player, false);
  expect(progress.checkpoint).toBe(zone.checkpoints[0]);
  advance(player, 165, 1);
  expect(player.y).toBeGreaterThan(world.height);
  expect(progress.update(player, false)).toBe(true);
  expect(player.x).toBe(80);
  expect(player.y).toBe(80);
  expect(progress.respawns).toBe(1);
  world.fillRect(80, 74, 8, 6, 1);
  player.x = 86;
  expect(progress.update(player, false)).toBe(true);
  world.fillRect(80, 74, 8, 6, 0);
  player.reset(zone.exit);
  progress.update(player, true);
  expect(progress.finished).toBe(true);
});
