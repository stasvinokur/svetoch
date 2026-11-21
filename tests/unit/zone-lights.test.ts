import { expect, test } from "vitest";
import { FIXED_STEP_SECONDS as dt } from "@domain/engine/sim/fixed-step";
import { Fireflies } from "@domain/game/fireflies";
import { FLARE_COLORS, FLARE_EVICTION_SECONDS, FLARE_LIFETIME, FLARE_LIMIT, Flares } from "@domain/game/flares";
import { terrainFixture } from "./zone-helpers";

test("a flare bounces, settles and fades before expiring", () => {
  const { terrain, world } = terrainFixture();
  world.fillRect(0, 83, 240, 37, 1);
  world.fillRect(90, 0, 8, 83, 1);
  const flares = new Flares(terrain);
  flares.throwFrom(50, 68, 1, 0, 2);
  for (let i = 0; i < 20; i++) flares.step(dt);
  expect(flares.vx[0]).toBeLessThan(0);
  expect(flares.x[0]).toBeLessThanOrEqual(87);
  for (let i = 20; i < 300; i++) flares.step(dt);
  expect(flares.vx[0]).toBe(0);
  expect(flares.vy[0]).toBe(0);
  expect(flares.y[0]).toBeCloseTo(80, 0);
  for (let i = 300; i < (FLARE_LIFETIME - 1) / dt; i++) flares.step(dt);
  expect(flares.power[0]).toBeGreaterThan(0);
  expect(flares.power[0]).toBeLessThan(0.5);
  for (let i = 0; i < 2 / dt; i++) flares.step(dt);
  expect(flares.count).toBe(0);
});

test("removing a settled flare's support restarts its fall and filling its body extinguishes it", () => {
  const { terrain, world } = terrainFixture();
  world.fillRect(0, 83, world.width, 37, 1);
  const flares = new Flares(terrain);
  flares.throwFrom(50, 68, 0, 1, 0);
  flares.throwFrom(150, 68, 0, 1, 0);
  for (let i = 0; i < 120; i++) flares.step(dt);
  const restingY = flares.y[0];
  expect(restingY).toBeCloseTo(80, 0);
  expect([...flares.vy.slice(0, 2)]).toEqual([0, 0]);

  world.erase(flares.x[0], 83, 8);
  world.fillRect(flares.x[1], Math.floor(flares.y[1]), 1, 1, 1);
  flares.step(dt);

  expect(flares.vy[0]).toBeGreaterThan(0);
  expect(flares.y[0]).toBeGreaterThan(restingY);
  expect(flares.power[0]).toBeGreaterThan(0);
  expect(flares.power[1]).toBe(0);
  expect(flares.count).toBe(1);
});

test("a ninth flare waits for the oldest to fade and the count stays at eight", () => {
  const { terrain } = terrainFixture();
  const flares = new Flares(terrain);
  expect(new Set(FLARE_COLORS.map(({ r, g, b }) => [r, g, b].join(","))).size).toBe(4);
  for (let i = 0; i < FLARE_LIMIT; i++) flares.throwFrom(60 + i * 4, 50, 1, -1, i % 4);
  expect(flares.count).toBe(FLARE_LIMIT);
  flares.throwFrom(140, 50, -1, -1, 2);
  flares.step(dt);
  expect(flares.count).toBe(FLARE_LIMIT);
  expect(flares.power[0]).toBeLessThan(1);
  expect(flares.power[0]).toBeGreaterThan(0);
  expect(flares.x[0]).toBeLessThan(80);
  expect(flares.power[1]).toBe(1);
  for (let i = 0; i < FLARE_EVICTION_SECONDS / dt; i++) flares.step(dt);
  expect(flares.count).toBe(FLARE_LIMIT);
  expect(flares.x[0]).toBeGreaterThan(130);
  expect(flares.color[0]).toBe(2);
});

test("clearing a queued scripted throw keeps all eight player flares alive", () => {
  const { terrain, world } = terrainFixture();
  world.fillRect(0, 83, 240, 37, 1);
  const flares = new Flares(terrain);
  for (let i = 0; i < FLARE_LIMIT; i++) flares.throwFrom(60 + i * 4, 50, 0, -1, 0);

  flares.throwFrom(140, 50, 0, -1, FLARE_COLORS[3]);
  flares.clearScripted();
  for (let i = 0; i < 60; i++) flares.step(dt);

  expect(flares.count).toBe(FLARE_LIMIT);
  expect([...flares.power]).toEqual(Array(FLARE_LIMIT).fill(1));
  expect([...flares.color]).toEqual(Array(FLARE_LIMIT).fill(0));
});

test("a cleared scripted flare frees a slot for queued player throws in order", () => {
  const { terrain, world } = terrainFixture();
  world.fillRect(0, 83, 240, 37, 1);
  const flares = new Flares(terrain);
  for (let i = 0; i < FLARE_LIMIT - 1; i++) flares.throwFrom(60 + i * 4, 50, 0, -1, 0);
  flares.throwFrom(120, 50, 0, -1, FLARE_COLORS[3]);
  flares.throwFrom(130, 50, 0, -1, FLARE_COLORS[3]);
  flares.throwFrom(140, 50, 0, -1, 2);
  flares.throwFrom(150, 50, 0, -1, 3);
  flares.step(dt);

  flares.clearScripted();
  flares.step(dt);
  expect(flares.color[FLARE_LIMIT - 1]).toBe(2);
  expect(flares.power[0]).toBeLessThan(1 - dt / FLARE_EVICTION_SECONDS);
  expect(flares.power[1]).toBe(1);
  for (let i = 0; i < 60; i++) flares.step(dt);

  expect(flares.count).toBe(FLARE_LIMIT);
  expect(flares.color[0]).toBe(3);
  expect([...flares.color.slice(1, -1)]).toEqual(Array(FLARE_LIMIT - 2).fill(0));
});

test("fireflies wander deterministically within bounds and guide a nearby player", () => {
  const { terrain } = terrainFixture();
  const origin = { x: 90, y: 60, count: 54, radius: 17, towardsExit: true };
  const exit = { x: 210, y: 60 };
  const make = () => new Fireflies([origin], exit, terrain, 72);
  const near = make();
  const copy = make();
  const far = make();
  const initialX = near.x[0];
  for (let i = 1; i < 120; i++) {
    near.step(dt, i * dt, 90, 61);
    copy.step(dt, i * dt, 90, 61);
    far.step(dt, i * dt, 235, 61);
  }
  expect(near.x).toEqual(copy.x);
  expect(near.y).toEqual(copy.y);
  expect(near.power).toEqual(copy.power);
  expect(near.x[0]).not.toBe(initialX);
  for (let i = 0; i < near.count; i++) {
    expect(near.x[i] - far.x[i]).toBeGreaterThan(28);
    expect(Math.hypot(far.x[i] - origin.x, far.y[i] - origin.y)).toBeLessThanOrEqual(origin.radius);
    expect(near.y[i]).toBeGreaterThan(0);
    expect(near.y[i]).toBeLessThan(terrain.world.height);
  }
});

test("fireflies stay inside the map at an edge", () => {
  const { terrain, world } = terrainFixture();
  const flies = new Fireflies([{ x: 4, y: 4, count: 20, radius: 40, towardsExit: true }],
    { x: 0, y: 0 }, terrain, 67);
  for (let t = 1; t < 60; t++) flies.step(dt, t * dt, 4, 4);
  expect(Math.min(...flies.x)).toBeGreaterThanOrEqual(3);
  expect(Math.min(...flies.y)).toBeGreaterThanOrEqual(3);
  expect(Math.max(...flies.x)).toBeLessThanOrEqual(world.width - 3);
  expect(Math.max(...flies.y)).toBeLessThanOrEqual(world.height - 3);
});

test("idle guidance moves and brightens only exit-guiding swarms", () => {
  const { terrain } = terrainFixture();
  const swarms = [
    { x: 90, y: 60, count: 6, radius: 4, towardsExit: true },
    { x: 90, y: 80, count: 6, radius: 4, towardsExit: false },
  ];
  const exit = { x: 210, y: 60 };
  const guided = new Fireflies(swarms, exit, terrain, 72);
  const normal = new Fireflies(swarms, exit, terrain, 72);
  for (let i = 1; i <= 60; i++) {
    guided.step(dt, i * dt, 235, 61, true);
    normal.step(dt, i * dt, 235, 61);
  }
  expect(guided.x[0] - normal.x[0]).toBeGreaterThan(10);
  expect(guided.power[0]).toBeGreaterThan(normal.power[0]);
  expect(guided.x.slice(6)).toEqual(normal.x.slice(6));
  expect(guided.power.slice(6)).toEqual(normal.power.slice(6));
});
