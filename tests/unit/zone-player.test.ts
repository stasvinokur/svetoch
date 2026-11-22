import { expect, test } from "vitest";
import { FIXED_STEP_SECONDS as dt } from "@domain/engine/sim/fixed-step";
import { Player } from "@domain/game/player";
import { ZoneProgress } from "@domain/game/zone-progress";
import { config, terrainFixture, zoneFixture } from "./zone-helpers";

function advance(player: Player, ticks: number, dir = 0, held = false): void {
  for (let i = 0; i < ticks; i++) player.step(dt, dir, held, false);
}

// With these parameters each tick moves 1 px horizontally and adds 4 px/s of vertical speed.
const integerStepConfig = { ...config, run_speed: 7.5, jump_height: 7.5, jump_length: 7.5 };

test.each([
  { surface: "floor", stoneY: 80, stoneHeight: 40, startY: 79, velocityY: 116, contactY: 80, grounded: true },
  { surface: "ceiling", stoneY: 48, stoneHeight: 8, startY: 71, velocityY: -124, contactY: 70, grounded: false },
])("a two-pixel vertical step stops at the $surface without overlap", (contact) => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, contact.stoneY, 240, contact.stoneHeight, 1);
  const player = new Player(integerStepConfig, { x: 20, y: contact.startY }, terrain, water);
  player.velocityY = contact.velocityY;

  player.step(dt, 0, true, false);

  expect(player.y).toBe(contact.contactY);
  expect(player.velocityY).toBe(0);
  expect(player.grounded).toBe(contact.grounded);
  expect(new ZoneProgress(zoneFixture()).update(player, false)).toBe(false);
});

test.each([
  { side: "left", wallX: 39, direction: -1 },
  { side: "right", wallX: 53, direction: 1 },
])("a one-pixel horizontal step stops at the $side wall without overlap", ({ wallX, direction }) => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, 80, 240, 40, 1);
  world.fillRect(wallX, 48, 8, 32, 1);
  const player = new Player(integerStepConfig, { x: 50, y: 80 }, terrain, water);

  player.step(dt, direction, false, false);

  expect(player.x).toBe(50);
  expect(player.y).toBe(80);
  expect(player.grounded).toBe(true);
  expect(new ZoneProgress(zoneFixture()).update(player, false)).toBe(false);
});

test.each([1, 2])("a one-pixel horizontal step climbs a %i px rise without overlap", (rise) => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, 80, 240, 40, 1);
  world.fillRect(53, 80 - rise, 8, rise, 1);
  const player = new Player(integerStepConfig, { x: 50, y: 80 }, terrain, water);

  player.step(dt, 1, false, false);

  expect(player.x).toBe(51);
  expect(player.y).toBe(80 - rise);
  expect(player.grounded).toBe(true);
  expect(new ZoneProgress(zoneFixture()).update(player, false)).toBe(false);
});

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

test.each([
  { id: "custom", halfWidth: undefined, range: 20 },
  { id: "zone2", halfWidth: undefined, range: 20 },
  { id: "custom", halfWidth: 36, range: 36 },
])("exit width comes from data or defaults to 20 pixels ($id, $halfWidth)", ({ id, halfWidth, range }) => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, 80, world.width, 40, 1);
  const definition = zoneFixture();
  const zone = { ...definition, id, exit: { ...definition.exit, halfWidth } };
  const player = new Player(config, zone.spawn, terrain, water);
  const progress = new ZoneProgress(zone);

  for (const side of [-1, 1]) {
    player.resetAt(zone.exit.x + side * (range + 0.1), zone.exit.y);
    progress.update(player, true);
    expect(progress.atExit).toBe(false);
    expect(progress.finished).toBe(false);
    player.resetAt(zone.exit.x + side * range, zone.exit.y);
    progress.update(player, false);
    expect(progress.atExit).toBe(true);
    expect(progress.finished).toBe(false);
  }
  player.resetAt(zone.exit.x, zone.exit.y - 15);
  progress.update(player, true);
  expect(progress.atExit).toBe(false);
  expect(progress.finished).toBe(false);
  player.reset(zone.exit);
  progress.update(player, true);
  expect(progress.finished).toBe(true);
});

test("a blocked checkpoint uses the nearest position above it that fits the whole hitbox", () => {
  const { world, terrain, water } = terrainFixture();
  world.fillRect(0, 80, world.width, 40, 1);
  const zone = zoneFixture();
  const checkpoint = zone.checkpoints[0];
  const player = new Player(config, checkpoint, terrain, water);
  const progress = new ZoneProgress(zone);
  progress.update(player, false);
  world.fillRect(checkpoint.x + 2, 77, 1, 3, 1);

  expect(progress.update(player, false)).toBe(true);
  expect(player.x).toBe(checkpoint.x);
  expect(player.y).toBe(77);
  for (let i = 0; i < 60; i++) {
    advance(player, 1);
    progress.update(player, false);
  }
  expect(progress.respawns).toBe(1);
  expect(player.grounded).toBe(true);
});

test.each([false, true])("a sealed checkpoint column falls back through the previous checkpoint to spawn (previous blocked: %s)",
  (previousBlocked) => {
    const { world, terrain, water } = terrainFixture();
    world.fillRect(0, 80, world.width, 40, 1);
    const previous = { x: 80, y: 80 };
    const checkpoint = { x: 130, y: 80 };
    const zone = { ...zoneFixture(), checkpoints: [previous, checkpoint] };
    const player = new Player(config, previous, terrain, water);
    const progress = new ZoneProgress(zone);
    progress.update(player, false);
    player.reset(checkpoint);
    progress.update(player, false);
    world.fillRect(checkpoint.x, 0, 1, checkpoint.y, 1);
    if (previousBlocked) world.fillRect(previous.x, 0, 1, previous.y, 1);

    expect(progress.update(player, false)).toBe(true);
    const expected = previousBlocked ? zone.spawn : previous;
    expect(player.x).toBe(expected.x);
    expect(player.y).toBe(expected.y);
    expect(player.blocked(player.x, player.y)).toBe(false);
  });
