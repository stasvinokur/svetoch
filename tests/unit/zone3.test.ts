import { expect, test } from "vitest";
import { InputAction, type InputState } from "@app/dto/input-state";
import { RenderFrame } from "@app/dto/render-frame";
import { DEFAULT_REFRESH_INTERVAL } from "@app/engine/refresh-interval";
import { nextPlayableZone, parsePlayableZone, ZoneNavigation } from "@app/game/zone-navigation";
import { ZoneScene } from "@app/game/zone-scene";
import { ForgeScene } from "@app/game/forge-scene";
import type { InputSource } from "@app/ports/input-source";
import { FIXED_STEP_SECONDS as dt } from "@domain/engine/sim/fixed-step";
import { LEVER_ACTIVE_SECONDS } from "@domain/game/forge-lever";
import { LAVA_CRUST_ID, LAVA_WAVE_HEIGHT } from "@domain/game/lava";
import { Player } from "@domain/game/player";
import { SPARK_LIMIT } from "@domain/game/sparks";
import { touchesLava } from "@domain/game/zone-progress";
import { BenchmarkRun } from "@infra/browser/benchmark-run";
import { decodeMaterialPng } from "@infra/browser/material-png";
import { config, loadMemoryZone } from "./zone-helpers";
import forgeManifest from "../../assets/zones/zone3/zone.json";
import grottoManifest from "../../assets/zones/zone2/zone.json";
// @ts-expect-error Node built-in types are outside the browser type configuration.
import { readFileSync } from "node:fs";

const forgePath = new URL("../../assets/zones/zone3/material.png", import.meta.url);
const grottoPath = new URL("../../assets/zones/zone2/material.png", import.meta.url);

async function loadBaked(path = forgePath, manifest: unknown = forgeManifest) {
  const { width, height, pixels } = await decodeMaterialPng(new Uint8Array(readFileSync(path)).buffer);
  return loadMemoryZone(manifest, width, height, pixels);
}

class GhostInput implements InputSource {
  actions = 0;
  pressed = 0;
  read(state: InputState): void {
    state.actions = this.actions;
    state.pressed = this.pressed;
    this.pressed = 0;
  }
}

function renderFrame(scene: ZoneScene): RenderFrame {
  return new RenderFrame(scene.spriteCapacity, scene.emitterCapacity);
}

test("ghost input clears the baked lava forge in 45–75 seconds without a respawn", async () => {
  const input = new GhostInput();
  const scene = new ZoneScene(await loadBaked(), config, input, 0);
  const frame = renderFrame(scene);
  const jumps = [431, 584, 737, 922, 1244, 1511, 1664, 1817, 2444, 2662, 3000];
  const leverTick = 2962;
  let normalEmitters = 0;
  let nextJump = 0;
  let jumpThrough = 0;
  for (let tick = 0; tick < 75 / dt && !scene.progress.finished; tick++) {
    input.actions = InputAction.moveRight;
    if (tick === jumps[nextJump]) {
      nextJump++;
      jumpThrough = tick + 88;
      input.pressed = InputAction.jump;
    }
    if (tick < jumpThrough) input.actions |= InputAction.jump;
    if (tick === 3131 || tick === leverTick) input.pressed |= InputAction.interact;
    if (tick === leverTick) {
      expect(scene.hints.active).toBe("lever");
      scene.buildFrame(frame, 1);
      normalEmitters = frame.emitterCount;
    }
    scene.simulate(dt);
    expect(scene.progress.respawns, `player at ${scene.player.x},${scene.player.y}, tick ${tick}`).toBe(0);
    if (tick === leverTick) {
      frame.clear();
      scene.buildFrame(frame, 1);
      expect(frame.emitterCount).toBe(normalEmitters + SPARK_LIMIT);
      expect(frame.droppedEmitters).toBe(0);
      expect(scene.hints.active).not.toBe("lever");
    }
  }
  expect(scene.progress.finished, `player at ${scene.player.x},${scene.player.y} after ${scene.time} s`).toBe(true);
  expect(scene.time).toBeCloseTo(52.2, 3);
  expect(scene.time).toBeGreaterThanOrEqual(45);
  expect(scene.time).toBeLessThanOrEqual(75);
});

test("a fall into the baked river returns to the last reached shore", async () => {
  const input = new GhostInput();
  const zone = await loadBaked();
  const scene = new ZoneScene(zone, config, input, 0);
  const shore = zone.definition.checkpoints[0];
  scene.player.reset(shore);
  input.actions = InputAction.moveRight;
  for (let tick = 0; tick < 120 && !scene.progress.respawns; tick++) scene.simulate(dt);
  expect(scene.progress.respawns).toBe(1);
  expect(scene.player.x).toBe(shore.x);
  expect(scene.player.y).toBe(shore.y);
});

test("hot metal on the hammer leaves the route clear", async () => {
  const zone = await loadBaked();
  const forge = ForgeScene.create(zone)!;
  forge.stepTerrain(0, 1040);
  const { x, y, length } = forgeManifest.pendulums[0];
  const rimY = y + length + 6;
  expect(zone.world.pixels[rimY * zone.world.width + x]).toBe(LAVA_CRUST_ID);
  const player = new Player(config, { x, y: rimY }, zone.terrain, zone.liquid);
  expect(forge.touchesLava(player)).toBe(false);
});

test("touching crust alone respawns the player without a solid collision", async () => {
  const zone = await loadBaked();
  const scene = new ZoneScene(zone, config, null, 0);
  const { x, y } = zone.definition.spawn;
  zone.world.fillRect(x - 2, y - 5, 4, 4, LAVA_CRUST_ID);
  expect(scene.player.blocked(scene.player.x, scene.player.y)).toBe(false);
  expect(touchesLava(scene.player, zone.terrain, zone.lava!)).toBe(false);
  scene.simulate(dt);
  expect(scene.progress.respawns).toBe(1);
  expect(scene.player.y).toBeLessThan(y - 5);
});

test("E switches the iron lever and lights its indicator for 1.5 seconds", async () => {
  const input = new GhostInput();
  const zone = await loadBaked();
  const scene = new ZoneScene(zone, config, input, 0);
  const { x, y } = forgeManifest.levers[0];
  const pixel = (dx: number, dy: number) => zone.world.pixels[(y + dy) * zone.world.width + x + dx];
  const state = () => [pixel(-10, 0), pixel(10, 0), pixel(8, 15), pixel(0, 20)];
  scene.player.reset({ x: x - 3, y: y + 26 });
  expect(state()).toEqual([zone.iron, 0, 0, zone.iron]);
  input.pressed = InputAction.interact;
  scene.simulate(dt);
  expect(state()).toEqual([0, zone.iron, LAVA_CRUST_ID, zone.iron]);
  for (let i = 1; i < LEVER_ACTIVE_SECONDS / dt; i++) scene.simulate(dt);
  expect(state()).toEqual([0, zone.iron, LAVA_CRUST_ID, zone.iron]);
  scene.simulate(dt);
  scene.simulate(dt);
  expect(state()).toEqual([zone.iron, 0, 0, zone.iron]);
});

test("filling with the current iron material survives the hammer swing and the lever throw", async () => {
  const input = new GhostInput();
  const zone = await loadBaked();
  const scene = new ZoneScene(zone, config, input, 0);
  const { x: hammerX, y, length } = forgeManifest.pendulums[0];
  const hammerY = y + length;
  const { x: leverX, y: leverY } = forgeManifest.levers[0];
  const { world, iron } = zone;
  const pixel = (x: number, y: number) => world.pixels[y * world.width + x];
  const fillIron = (x: number, y: number) =>
    scene.applyScriptCommand({ type: "fill", x, y, width: 1, height: 1, material: iron! });

  scene.player.reset(zone.definition.checkpoints[3]);
  scene.simulate(dt);
  scene.simulate(dt);
  expect(pixel(hammerX, hammerY)).toBe(iron);
  expect(pixel(hammerX + 1, hammerY)).toBe(iron);
  fillIron(hammerX, hammerY);
  for (let i = 0; i < 72; i++) scene.simulate(dt);
  expect(pixel(hammerX, hammerY)).toBe(iron);
  expect(pixel(hammerX + 1, hammerY)).toBe(0);

  scene.player.reset({ x: leverX - 3, y: leverY + 26 });
  expect(pixel(leverX - 10, leverY)).toBe(iron);
  expect(pixel(leverX - 9, leverY)).toBe(iron);
  fillIron(leverX - 10, leverY);
  input.pressed = InputAction.interact;
  scene.simulate(dt);
  expect(pixel(leverX + 10, leverY)).toBe(iron);
  expect(pixel(leverX - 10, leverY)).toBe(iron);
  expect(pixel(leverX - 9, leverY)).toBe(0);
});

test("restart restores the initial forge pose and restarts its animation from time zero", async () => {
  const input = new GhostInput();
  const zone = await loadBaked();
  const scene = new ZoneScene(zone, config, input, 0);
  const { world } = scene;
  const initial = world.pixels.slice();
  const shore = zone.definition.checkpoints[3];
  const { x, y } = forgeManifest.levers[0];
  const lamp = (y + 15) * world.width + x + 8;
  scene.player.reset(shore);
  for (let i = 0; i < 72; i++) scene.simulate(dt);
  scene.player.reset({ x: x - 3, y: y + 26 });
  input.pressed = InputAction.interact;
  scene.simulate(dt);
  expect(world.pixels[lamp]).toBe(LAVA_CRUST_ID);
  const pool = zone.definition.pools[1];
  scene.applyScriptCommand({ type: "dig", x: pool.x + 8, y: pool.y + 12, radius: 8 });

  scene.restart();

  expect(world.pixels.every((id, i) => id === initial[i])).toBe(true);
  expect(world.dirty).toEqual({ left: 0, top: 0, right: world.width, bottom: world.height });
  const fresh = new ZoneScene(await loadBaked(), config, null, 0);
  for (const candidate of [scene, fresh]) {
    candidate.player.reset(shore);
    for (let i = 0; i < 36; i++) candidate.simulate(dt);
  }
  expect(world.pixels.every((id, i) => id === fresh.world.pixels[i])).toBe(true);
});

test("the eight-second tour follows the route, throws flares, and puts 48 sparks in the GI frame", async () => {
  const zone = await loadBaked();
  const scene = new ZoneScene(zone, config, null, 0, 8);
  const frame = renderFrame(scene);
  const run = new BenchmarkRun(8, scene, true);
  run.start(0);
  let peakSparks = 0;
  for (let tick = 0; tick <= 480; tick++) {
    frame.clear();
    run.buildFrame(frame, tick * (1000 * dt));
    run.recordFrame(0, frame.emitterCount);
    expect(scene.player.blocked(scene.player.x, scene.player.y), `tour tick ${tick}`).toBe(false);
    expect(touchesLava(scene.player, zone.terrain, zone.lava!), `tour tick ${tick}`).toBe(false);
    if (scene.player.y >= forgeManifest.pools[0].y - LAVA_WAVE_HEIGHT - 1) {
      expect(touchesLava(scene.player, zone.terrain, LAVA_CRUST_ID), `tour tick ${tick}`).toBe(false);
    }
    expect(frame.droppedEmitters).toBe(0);
    const sparks = frame.emitterVisibleDisk.subarray(0, frame.emitterCount).reduce((sum, flag) => sum + flag, 0);
    peakSparks = Math.max(peakSparks, sparks);
  }
  expect(scene.player.x).toBe(forgeManifest.exit.x);
  expect(scene.tourProgress).toBe(1);
  expect(scene.flares.count).toBeGreaterThan(0);
  expect(peakSparks).toBe(SPARK_LIMIT);
  expect(run.summarizeTour("zone3", scene.tourProgress, DEFAULT_REFRESH_INTERVAL)).toEqual({
    zone: "zone3", progress: 1, emitters: { p50: 2, max: 51 },
  });
});

test("Next from a completed grotto loads a fresh playable forge", async () => {
  const grotto = await loadBaked(grottoPath, grottoManifest);
  const forge = await loadBaked();
  let scene = new ZoneScene(grotto, config, null, 0);
  scene.player.reset(grotto.definition.exit);
  scene.progress.update(scene.player, true);
  expect(scene.progress.finished).toBe(true);
  const next = nextPlayableZone(scene.zone.definition.id);
  expect(next).toBe("zone3");

  const navigation = new ZoneNavigation(async (id) => id === "zone3" ? forge : grotto, (zone) => {
    scene = new ZoneScene(zone, config, null, 0);
  });
  await expect(navigation.open(next!)).resolves.toBe(true);
  expect(scene.world).toBe(forge.world);
  expect(scene.player.x).toBe(forge.definition.spawn.x);
  expect(scene.progress.finished).toBe(false);
  expect(nextPlayableZone(scene.zone.definition.id)).toBe("zone4");
  expect(parsePlayableZone("zone3")).toBe("zone3");
});
