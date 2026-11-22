import { expect, test } from "vitest";
import { InputAction, type InputState } from "@app/dto/input-state";
import { RenderFrame } from "@app/dto/render-frame";
import { ZoneNavigation } from "@app/game/zone-navigation";
import { ZoneScene } from "@app/game/zone-scene";
import type { InputSource } from "@app/ports/input-source";
import type { LightProbe } from "@app/ports/light-probe";
import { FIXED_STEP_SECONDS as dt } from "@domain/engine/sim/fixed-step";
import { BLOCK_SIZE } from "@domain/game/zone";
import { decodeMaterialPng } from "@infra/browser/material-png";
import { config, loadMemoryZone } from "./zone-helpers";
import manifest from "../../assets/zones/zone2/zone.json";
import caveManifest from "../../assets/zones/zone1/zone.json";
// @ts-expect-error Node built-in types are outside the browser type configuration.
import { readFileSync } from "node:fs";

const cavePath = new URL("../../assets/zones/zone1/material.png", import.meta.url);
const grottoPath = new URL("../../assets/zones/zone2/material.png", import.meta.url);

async function loadBaked(path = grottoPath, data: unknown = manifest) {
  const { width, height, pixels } = await decodeMaterialPng(new Uint8Array(readFileSync(path)).buffer);
  return loadMemoryZone(data, width, height, pixels);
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

class RecordedLight implements LightProbe {
  brightness = 0;
  first = 0;
  count = 1;
  readLight() { return null; }
  readPoints(destination: Float32Array): void {
    destination.fill(0);
    destination.fill(this.brightness, this.first, this.first + this.count);
  }
}

test("ghost input walks the baked grotto, including the crystal steps, in 45–75 seconds", async () => {
  const input = new GhostInput();
  const scene = new ZoneScene(await loadBaked(), config, input, 0);
  // Recorded rightward movement with 45-tick jumps before the eleven rises.
  const jumps = [895, 1146, 1877, 2139, 2248, 2389, 2553, 2684, 2782, 2880, 2979];
  let nextJump = 0;
  let jumpThrough = 0;
  for (let tick = 0; tick < 75 / dt && !scene.progress.finished; tick++) {
    input.actions = InputAction.moveRight;
    if (tick === jumps[nextJump]) {
      nextJump++;
      jumpThrough = tick + 45;
      input.pressed = InputAction.jump;
    }
    if (tick < jumpThrough) input.actions |= InputAction.jump;
    if (tick === 3093) input.pressed |= InputAction.interact;
    scene.simulate(dt);
  }
  expect(scene.progress.finished, `player at ${scene.player.x},${scene.player.y} after ${scene.time} s`).toBe(true);
  expect(scene.progress.respawns).toBe(0);
  expect(scene.time).toBeCloseTo(51.5667, 3);
  expect(scene.time).toBeGreaterThanOrEqual(45);
  expect(scene.time).toBeLessThanOrEqual(75);
});

test("E reaches the first grotto crystal from across the floor under its hint", async () => {
  const input = new GhostInput();
  const zone = await loadBaked();
  const scene = new ZoneScene(zone, config, input, 0);
  const hint = zone.definition.hints.find(({ kind }) => kind === "crystal");
  if (!hint) throw new Error("The grotto has no crystal hint");
  const right = hint.x + hint.width;
  const y = hint.y + hint.height;

  for (let x = hint.x; x <= right; x += 0.5) {
    scene.restart();
    scene.player.reset({ x, y });
    scene.simulate(dt);
    expect(scene.player.grounded, `floor at x=${x}`).toBe(true);
    expect(scene.progress.respawns, `spawn at x=${x}`).toBe(0);
    expect(scene.hints.active, `hint at x=${x}`).toBe(x < right ? "crystal" : null);

    input.pressed = InputAction.interact;
    scene.simulate(dt);
    expect(scene.crystals.charge[0], `strike from x=${x}`).toBeCloseTo(0.85);
    expect(scene.hints.active).toBeNull();
  }
});

test("grotto data guides players up to the lit threshold even if the zone is renamed", async () => {
  const input = new GhostInput();
  const grotto = new ZoneScene(await loadBaked(grottoPath, { ...manifest, id: "custom" }), config, input, 0);
  expect(grotto.zone.definition.exit.halfWidth).toBe(36);

  for (const [x, y] of [[270, 38], [280, 37], [288.5, 36]]) {
    grotto.player.resetAt(x * BLOCK_SIZE, y * BLOCK_SIZE);
    input.pressed = InputAction.interact;
    grotto.simulate(dt);
    expect(grotto.hints.active).toBe("exitApproach");
    expect(grotto.progress.atExit).toBe(false);
    expect(grotto.progress.finished).toBe(false);
  }

  const { exit } = grotto.zone.definition;
  grotto.player.resetAt(exit.x - 4 * BLOCK_SIZE, exit.y);
  grotto.simulate(dt);
  expect(grotto.hints.active).toBe("action");
  expect(grotto.progress.atExit).toBe(true);
  input.pressed = InputAction.interact;
  grotto.simulate(dt);
  expect(grotto.progress.finished).toBe(true);

  const cave = new ZoneScene(await loadBaked(cavePath, caveManifest), config, null, 0);
  const caveExit = cave.zone.definition.exit;
  cave.player.resetAt(caveExit.x - 4 * BLOCK_SIZE, caveExit.y);
  cave.simulate(dt);
  expect(cave.progress.atExit).toBe(false);
});

test("an unlit high crystal teaches throwing after the player strikes the first crystal", async () => {
  const input = new GhostInput();
  const scene = new ZoneScene(await loadBaked(), config, input, 0);
  scene.player.resetAt(scene.crystals.x[0], scene.zone.definition.spawn.y);
  input.pressed = InputAction.interact;
  scene.simulate(dt);
  expect(scene.hints.crystalHintUsed).toBe(true);
  expect(scene.hints.active).toBeNull();

  const high = 1;
  const x = scene.crystals.x[high];
  const floor = scene.zone.definition.spawn.y;
  scene.player.resetAt(x - 6 * BLOCK_SIZE, floor);
  scene.simulate(dt);
  expect(scene.hints.active).toBeNull();

  scene.player.resetAt(x, floor);
  input.pressed = InputAction.interact;
  scene.simulate(dt);
  expect(scene.hints.active).toBe("highCrystal");
  expect(scene.crystals.strength[high]).toBe(0);

  const probe = new RecordedLight();
  probe.first = high;
  probe.brightness = 0.8;
  scene.probe = probe;
  scene.simulate(dt);
  expect(scene.crystals.strength[high]).toBeGreaterThan(0);
  expect(scene.hints.active).toBeNull();
});

test("nearby flare light retires the crystal hint through the zone scene", async () => {
  const input = new GhostInput();
  const scene = new ZoneScene(await loadBaked(), config, input, 0);
  const probe = new RecordedLight();
  scene.probe = probe;
  scene.player.resetAt(scene.crystals.x[0], scene.zone.definition.spawn.y);

  probe.first = 6;
  probe.brightness = 0.8;
  scene.simulate(dt);
  expect(scene.crystals.activeCount).toBe(1);
  expect(scene.hints.active).toBe("crystal");

  input.pressed = InputAction.throw;
  scene.simulate(dt);
  expect(scene.flares.count).toBe(1);
  expect(scene.hints.active).toBe("crystal");

  probe.first = 0;
  scene.simulate(dt);
  expect(scene.crystals.charge[0]).toBeGreaterThan(0);
  expect(scene.hints.active).toBeNull();

  probe.brightness = 0;
  for (let tick = 0; tick < 8 / dt; tick++) scene.simulate(dt);
  expect(scene.crystals.activeCount).toBe(0);
  expect(scene.hints.active).toBeNull();

  scene.restart();
  scene.player.resetAt(scene.crystals.x[0], scene.zone.definition.spawn.y);
  scene.simulate(dt);
  expect(scene.hints.active).toBe("crystal");
});

test("the grotto tour charges visible crystals from sampled light and finishes at the exit", async () => {
  const scene = new ZoneScene(await loadBaked(), config, null, 20261121, 8);
  const probe = new RecordedLight();
  scene.probe = probe;
  const frame = new RenderFrame(scene.spriteCapacity, scene.emitterCapacity, scene.crystals.entities.length);
  scene.buildFrame(frame, 1);
  expect(frame.probeCount).toBeGreaterThan(0);
  expect(frame.probeIndices[0]).toBe(0);
  expect(frame.emitterCount).toBe(2);

  probe.brightness = 1.1;
  scene.seekBenchmarkCamera(800);
  frame.clear();
  scene.buildFrame(frame, 1);
  expect(frame.emitterCount).toBeGreaterThan(2);
  expect(scene.crystals.activeCount).toBe(1);
  expect(scene.flares.count).toBe(1);
  expect(frame.droppedEmitters).toBe(0);
  expect(frame.droppedSprites).toBe(0);
  scene.seekBenchmarkCamera(8000);
  expect(scene.player.x).toBe(manifest.exit.x);
  expect(scene.tourProgress).toBe(1);
});

test("zone navigation swaps a completed cave for a fresh grotto with a fake loader", async () => {
  const cave = await loadBaked(cavePath, caveManifest);
  const grotto = await loadBaked();
  let scene = new ZoneScene(cave, config, null, 0);
  scene.player.reset(cave.definition.exit);
  scene.progress.update(scene.player, true);
  expect(scene.progress.finished).toBe(true);

  const navigation = new ZoneNavigation(async (id) => id === "zone1" ? cave : grotto, (zone) => {
    scene = new ZoneScene(zone, config, null, 0);
  });
  const transition = navigation.open("zone2");
  expect(navigation.loading).toBe(true);
  expect(scene.progress.finished).toBe(true);
  await expect(transition).resolves.toBe(true);
  expect(navigation.loading).toBe(false);
  expect(scene.world).toBe(grotto.world);
  expect(scene.player.x).toBe(grotto.definition.spawn.x);
  expect(scene.progress.finished).toBe(false);
  expect(scene.crystals.entities).toHaveLength(manifest.crystals.length);
});

test("a slow superseded load and a failed load both leave the active zone intact", async () => {
  const cave = await loadBaked(cavePath, caveManifest);
  const grotto = await loadBaked();
  let active = cave;
  let finish: (value: typeof grotto) => void = () => {};
  const slow = new Promise<typeof grotto>((resolve) => { finish = resolve; });
  let broken = false;
  const navigator = new ZoneNavigation((id) => {
    if (broken) return Promise.reject(new Error("pack missing"));
    return id === "zone2" ? slow : Promise.resolve(cave);
  }, (zone) => { active = zone; });
  const old = navigator.open("zone2");
  await navigator.open("zone1");
  finish(grotto);
  await expect(old).resolves.toBe(false);
  broken = true;
  await expect(navigator.open("zone2")).rejects.toThrow("pack missing");
  expect(navigator.loading).toBe(false);
  expect(active).toBe(cave);
});

test("three differently colored crystals emit together in the narrow passage", async () => {
  const scene = new ZoneScene(await loadBaked(), config, null, 0);
  scene.player.reset(scene.zone.definition.checkpoints[2]);
  const probe = new RecordedLight();
  probe.first = 6;
  probe.count = 3;
  probe.brightness = 0.8;
  scene.probe = probe;
  for (let tick = 0; tick < 35; tick++) scene.simulate(dt);
  expect(scene.hints.active).toBe("color");

  const frame = new RenderFrame(scene.spriteCapacity, scene.emitterCapacity, scene.crystals.entities.length);
  scene.buildFrame(frame, 1);
  const colors = manifest.crystals.slice(6, 9).map(({ x, y }) => {
    const i = frame.emitterX.subarray(0, frame.emitterCount).indexOf(x);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(frame.emitterY[i]).toBe(y);
    expect(frame.emitterPower[i]).toBeCloseTo(4.5);
    return [frame.emitterR[i], frame.emitterG[i], frame.emitterB[i]];
  });
  expect(colors[0][0]).toBeLessThan(colors[0][1]);
  expect(colors[1][1]).toBeLessThan(colors[1][2]);
  expect(colors[2][2]).toBeLessThan(colors[2][0]);
});
