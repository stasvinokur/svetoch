import { expect, test } from "vitest";
import { InputAction, type InputState } from "@app/dto/input-state";
import { RcSprite } from "@app/dto/rc-sprite";
import { RenderFrame } from "@app/dto/render-frame";
import { ZoneScene } from "@app/game/zone-scene";
import type { InputSource } from "@app/ports/input-source";
import { FIXED_STEP_SECONDS as dt } from "@domain/engine/sim/fixed-step";
import { decodeMaterialPng } from "@infra/browser/material-png";
import { config, loadMemoryZone } from "./zone-helpers";
import manifest from "../../assets/zones/zone1/zone.json";
// Vitest uses Node to read the local baker output. The decoder below is the browser decoder.
// @ts-expect-error Node built-in types are outside the project's browser type configuration.
import { readFileSync } from "node:fs";

class RecordedInput implements InputSource {
  actions = 0;
  pressed = 0;
  wheel = 0;
  aimed = false;
  aimX = 0;
  aimY = 0;

  read(state: InputState): void {
    state.actions = this.actions;
    state.pressed = this.pressed;
    state.wheel = this.wheel;
    state.pointerPressed = this.aimed;
    state.aimX = this.aimX;
    state.aimY = this.aimY;
    this.pressed = this.wheel = 0;
    this.aimed = false;
  }
}

const path = new URL("../../assets/zones/zone1/material.png", import.meta.url);
const baked = decodeMaterialPng(new Uint8Array(readFileSync(path)).buffer);

async function loadBaked() {
  const { width, height, pixels } = await baked;
  return loadMemoryZone(manifest, width, height, pixels);
}

test("loads the baked world and validates the version, dimensions, material IDs and all entities", async () => {
  const { width, height, pixels } = await baked;
  const zone = await loadBaked();
  expect([zone.world.width, zone.world.height]).toEqual([3200, 416]);
  expect([zone.world.pixels[340 * width + 60], zone.world.pixels[360 * width + 100],
    zone.world.pixels[360 * width + 1400], zone.world.pixels[70 * width + 706]]).toEqual([0, 1, 4, 6]);
  expect(zone.definition.spawn).toEqual({ x: 60, y: 352 });
  expect(zone.definition.exit).toEqual(manifest.exit);
  expect(zone.definition.checkpoints).toHaveLength(6);
  expect(zone.definition.lights[0].flicker).toEqual({ amount: 0.18, hz: 4 });
  expect(zone.definition.pools[0].material).toBe(zone.liquid);
  expect(zone.definition.hints.map(({ kind }) => kind)).toEqual(["throw", "color", "jump", "action"]);
  expect(zone.definition.fireflies.reduce((total, swarm) => total + swarm.count, 0)).toBe(70);
  await expect(loadMemoryZone({ ...manifest, version: 2 }, width, height, pixels)).rejects.toThrow("version");
  await expect(loadMemoryZone(manifest, width + 1, height, pixels)).rejects.toThrow("размер");
  await expect(loadMemoryZone({ ...manifest, fireflies: [{ ...manifest.fireflies[0], count: -1 }] },
    width, height, pixels)).rejects.toThrow("fireflies[0].count");
  await expect(loadMemoryZone({ ...manifest, spawn: { x: -1, y: 352 } }, width, height, pixels))
    .rejects.toThrow("spawn");
  await expect(loadMemoryZone({ ...manifest, hints: [{ ...manifest.hints[0], kind: "unknown" }] },
    width, height, pixels)).rejects.toThrow("hints[0].kind");
  const corrupt = pixels.slice();
  corrupt[0] = 255;
  await expect(loadMemoryZone(manifest, width, height, corrupt)).rejects.toThrow("ID материала 255");
});

test("loads exit width and approach hints for a zone with an arbitrary id", async () => {
  const { width, height, pixels } = await baked;
  const zone = await loadMemoryZone({
    ...manifest, id: "custom",
    exit: { ...manifest.exit, halfWidth: 36 },
    hints: [{ ...manifest.hints[0], kind: "exitApproach" }],
  }, width, height, pixels);
  expect(zone.definition.exit).toEqual({ ...manifest.exit, halfWidth: 36 });
  expect(zone.definition.hints[0].kind).toBe("exitApproach");
});

test.each([0, -1, Infinity, NaN, null, true, "36", manifest.width + 1])(
  "rejects invalid exit width %s in a baked manifest",
  async (halfWidth) => {
    const { width, height, pixels } = await baked;
    await expect(loadMemoryZone({ ...manifest, exit: { ...manifest.exit, halfWidth } },
      width, height, pixels)).rejects.toThrow("exit.halfWidth");
  },
);

test("handles number keys, signed wheel steps and world-space pointer aim", async () => {
  const input = new RecordedInput();
  const scene = new ZoneScene(await loadBaked(), config, input, 1);
  const frame = new RenderFrame(scene.spriteCapacity, scene.emitterCapacity);
  scene.buildFrame(frame, 1);
  for (const action of [InputAction.color1, InputAction.color2, InputAction.color3, InputAction.color4]) {
    input.pressed = action;
    scene.simulate(dt);
    expect(COLORS[scene.selectedColor]).toBe(action);
  }
  input.wheel = 1;
  input.pressed = InputAction.throw;
  scene.simulate(dt);
  expect(scene.flares.color[0]).toBe(0);
  expect(scene.flares.vx[0]).toBeGreaterThan(0);
  expect(scene.flares.vy[0]).toBeLessThan(0);

  input.wheel = -1;
  input.pressed = InputAction.throw;
  input.aimed = true;
  input.aimX = (scene.player.x - 20 - frame.cameraX) / 640;
  input.aimY = (scene.player.y - 8 - frame.cameraY) / 360;
  scene.simulate(dt);
  expect(scene.flares.color[1]).toBe(3);
  expect(scene.flares.vx[1]).toBeLessThan(0);
  expect(scene.flares.vy[1]).toBeCloseTo(185 * dt);
});
const COLORS = [InputAction.color1, InputAction.color2, InputAction.color3, InputAction.color4];

test("ghost input walks the baked zone from spawn to its exit", async () => {
  const input = new RecordedInput();
  const zone = await loadBaked();
  const scene = new ZoneScene(zone, config, input, 0);
  // Fixed-step input recording, held right throughout. Each jump is held for 45 ticks.
  const jumps = [618, 771, 2803, 2949, 4207, 4294, 4382, 4491, 4600];
  let nextJump = 0;
  let jumpThrough = 0;
  for (let tick = 0; tick < 120 / dt && !scene.progress.finished; tick++) {
    input.actions = InputAction.moveRight;
    if (tick === jumps[nextJump]) {
      nextJump++;
      jumpThrough = tick + 45;
      input.pressed = InputAction.jump;
    }
    if (tick < jumpThrough) input.actions |= InputAction.jump;
    if (scene.progress.atExit) input.pressed = InputAction.interact;
    scene.simulate(dt);
  }
  expect(scene.progress.finished).toBe(true);
  expect(scene.progress.respawns).toBe(0);
  expect(scene.time).toBeCloseTo(77.9333, 3);
  expect(scene.time).toBeGreaterThanOrEqual(60);
  expect(scene.time).toBeLessThanOrEqual(120);

  scene.restart();
  expect(scene.progress.finished).toBe(false);
  expect(scene.progress.checkpoint).toBe(zone.definition.spawn);
  expect(scene.player.x).toBe(zone.definition.spawn.x);
  expect(scene.camera.x).toBe(0);
  expect(scene.time).toBe(0);
});

test("restarting after a thrown flare restores the candle and the first hint", async () => {
  const input = new RecordedInput();
  const scene = new ZoneScene(await loadBaked(), config, input, 1);
  const frame = new RenderFrame(scene.spriteCapacity, scene.emitterCapacity);
  for (let i = 0; i < 60; i++) scene.simulate(dt);
  expect(scene.hints.active).toBe("throw");
  input.pressed = InputAction.color3 | InputAction.throw;
  scene.simulate(dt);
  expect(scene.flares.count).toBe(1);
  expect(scene.selectedColor).toBe(2);
  expect(scene.hints.active).toBeNull();

  scene.restart();
  scene.buildFrame(frame, 1);
  expect(frame.sceneTime).toBe(0);
  expect(frame.emitterCount).toBe(1);
  expect(scene.flares.count).toBe(0);
  expect(scene.selectedColor).toBe(0);
  for (let i = 0; i < 60; i++) scene.simulate(dt);
  expect(scene.hints.active).toBe("throw");
});

test("restart restores the baked world in place after Python builds over the spawn", async () => {
  const { pixels } = await baked;
  const zone = await loadBaked();
  const scene = new ZoneScene(zone, config, null, 0);
  const { world } = scene;
  const { x, y } = zone.definition.spawn;
  scene.applyScriptCommand({ type: "fill", x: x - 16, y: y - 24, width: 32, height: 32, material: zone.stone });
  expect(scene.player.blocked(x, y)).toBe(true);
  for (let i = 0; i < 60; i++) scene.simulate(dt);
  expect(scene.progress.respawns).toBe(1);
  expect(scene.player.blocked(scene.player.x, scene.player.y)).toBe(false);
  scene.applyScriptCommand({ type: "dig", x, y: y + 16, radius: 5 });
  world.clearDirty();

  scene.restart();

  expect(scene.world).toBe(world);
  expect(world.pixels.every((id, i) => id === pixels[i])).toBe(true);
  expect(world.dirty).toEqual({ left: 0, top: 0, right: world.width, bottom: world.height });
  expect(scene.player.blocked(x, y)).toBe(false);
  for (let i = 0; i < 60; i++) scene.simulate(dt);
  expect(scene.progress.respawns).toBe(0);
  expect(scene.player.y).toBe(y);
});

test("the start has one candle and the swarms have small sprites with separate GI disks", async () => {
  const zone = await loadBaked();
  const scene = new ZoneScene(zone, config, null, 1, 8);
  const frame = new RenderFrame(scene.spriteCapacity, scene.emitterCapacity);
  scene.buildFrame(frame, 1);
  expect(zone.materials[0]).toMatchObject({ solid: false, occluder: false });
  expect(zone.materials[0].albedo.r).toBeGreaterThan(0);
  expect(zone.materials[0].albedo.r).toBeLessThan(zone.materials[zone.stone].albedo.r);
  expect(frame.emitterCount).toBe(1);
  expect(frame.emitterRadius[0]).toBe(4);
  expect(frame.emitterPower[0]).toBe(9);
  expect(frame.spriteFlags[0]).toBe(RcSprite.candle);
  expect(frame.spriteHeight[0]).toBe(14);

  frame.clear();
  scene.seekBenchmarkCamera(1850);
  scene.buildFrame(frame, 1);
  const sprites = frame.spriteFlags.slice(0, frame.spriteCount);
  const fly = sprites.indexOf(RcSprite.firefly);
  expect([...sprites].filter((flag) => flag === RcSprite.firefly)).toHaveLength(18);
  expect(frame.spriteWidth[fly]).toBe(2);
  expect(frame.spriteHeight[fly]).toBe(2);
  expect([...frame.emitterRadius.slice(0, frame.emitterCount)].filter((radius) => radius === 3.5)).toHaveLength(18);
  expect(frame.droppedEmitters).toBe(0);
  expect(frame.droppedSprites).toBe(0);
  expect(frame.sceneTime).toBeCloseTo(1.85);
});

test("the whole-zone tour produces the same visit and throw history for different frame cadences", async () => {
  const zone = await loadBaked();
  const once = new ZoneScene(zone, config, null, 20261121, 8);
  const stepped = new ZoneScene(zone, config, null, 20261121, 8);
  const historical = new ZoneScene(zone, config, null, 20261121, 5);
  const frame = new RenderFrame(once.spriteCapacity, once.emitterCapacity);
  for (let i = 0; i < 4000; i += 171) stepped.seekBenchmarkCamera(i);
  stepped.seekBenchmarkCamera(4000);
  expect(stepped.camera.x).toBe(1280);
  stepped.seekBenchmarkCamera(8000);
  once.seekBenchmarkCamera(8000);
  expect(once.player.x).toBe(zone.definition.exit.x);
  expect(once.camera.x).toBe(zone.world.width - 640);
  expect(once.tourProgress).toBe(1);
  expect(stepped.flares.x).toEqual(once.flares.x);
  expect(stepped.fireflies.x).toEqual(once.fireflies.x);
  expect([...once.flares.color.slice(0, 3)]).toEqual([0, 1, 2]);
  expect(once.flares.count).toBe(3);

  historical.seekBenchmarkCamera(5000);
  historical.buildFrame(frame, 1);
  expect(frame.emitterCount).toBe(20);
});
