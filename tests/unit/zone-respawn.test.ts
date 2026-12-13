import { expect, test } from "vitest";
import { ZoneScene } from "@app/game/zone-scene";
import { validateScriptBatch } from "@domain/engine/scripting/script-command";
import { FIXED_STEP_SECONDS as dt } from "@domain/engine/sim/fixed-step";
import { LAVA_CRUST_ID } from "@domain/game/lava";
import { BLOCK_SIZE } from "@domain/game/zone";
import { touchesLava } from "@domain/game/zone-progress";
import { decodeMaterialPng } from "@infra/browser/material-png";
import { config, loadMemoryZone } from "./zone-helpers";
import cave from "../../assets/zones/zone1/zone.json";
import forge from "../../assets/zones/zone3/zone.json";
import dawn from "../../assets/zones/zone4/zone.json";
// @ts-expect-error Node built-in types are outside the browser type configuration.
import { readFileSync } from "node:fs";

async function bakedScene(manifest: { id: string }) {
  const path = new URL(`../../assets/zones/${manifest.id}/material.png`, import.meta.url);
  const { width, height, pixels } = await decodeMaterialPng(new Uint8Array(readFileSync(path)).buffer);
  const zone = await loadMemoryZone(manifest, width, height, pixels);
  return new ZoneScene(zone, config, null, 0);
}

test.each([
  { manifest: forge, x: 5, y: 38, height: 5 },
  { manifest: dawn, x: 8, y: 38, height: 5 },
  { manifest: cave, x: 7, y: 32, height: 12 },
])("$manifest.id escapes world.fill($x, $y, 1, $height) without undoing it", async ({ manifest, x, y, height }) => {
  const scene = await bakedScene(manifest);
  const { player, world, zone } = scene;
  const batch = validateScriptBatch([{ type: "fill", x, y, width: 1, height, material: "stone" }],
    world.width, world.height, BLOCK_SIZE, 0, new Map([["stone", zone.stone]]));
  scene.applyScriptCommand(batch.commands[0]);
  expect(player.blocked(player.x, player.y)).toBe(true);
  for (let i = 0; i < 120; i++) scene.simulate(dt);
  expect(scene.progress.respawns).toBe(1);
  expect(player.blocked(player.x, player.y)).toBe(false);
  expect(player.grounded).toBe(true);
  expect(player.x).toBeGreaterThan(zone.definition.spawn.x);
  expect(world.pixels[(zone.definition.spawn.y - 1) * world.width + zone.definition.spawn.x]).toBe(zone.stone);
});

test.each([forge, cave])("$id skips neighboring columns with lava or crust at the hitbox edge", async (manifest) => {
  const scene = await bakedScene(manifest);
  const { zone, world, player } = scene;
  const { x, y } = zone.definition.spawn;
  world.fillRect(x, 0, 1, y, zone.stone);
  world.fillRect(x - 6, y - 1, 1, 1, zone.lava!);
  world.fillRect(x + 6, y - player.height, 1, 1, LAVA_CRUST_ID);
  scene.simulate(dt);
  expect(scene.progress.respawns).toBe(1);
  expect(player.grounded).toBe(true);
  expect(touchesLava(player, zone.terrain, zone.lava!)).toBe(false);
  expect(touchesLava(player, zone.terrain, LAVA_CRUST_ID)).toBe(false);
  expect(world.pixels[(y - 1) * world.width + x]).toBe(zone.stone);
});

test("a sealed neighborhood restores only the baked start, including its floor", async () => {
  const scene = await bakedScene(cave);
  const { player, world, zone } = scene;
  const { x, y } = zone.definition.spawn;
  const original = world.pixels.slice();
  world.fillRect(0, 0, 180, world.height, zone.stone);
  world.fillRect(x - 2, y, 4, 1, 0);
  world.clearDirty();
  scene.simulate(dt);
  expect(world.dirty).not.toBeNull();
  expect(world.dirty!.right).toBeLessThan(180);
  expect(world.pixels[(y - 1) * world.width + 150]).toBe(zone.stone);
  for (let py = y - player.height; py <= y; py++) {
    const offset = py * world.width + x;
    for (let px = -player.halfWidth; px < player.halfWidth; px++) {
      expect(world.pixels[offset + px]).toBe(original[offset + px]);
    }
  }
  for (let i = 0; i < 60; i++) scene.simulate(dt);
  expect(scene.progress.respawns).toBe(1);
  expect(player).toMatchObject({ x, y, grounded: true });
  expect(player.blocked(x, y)).toBe(false);
});
