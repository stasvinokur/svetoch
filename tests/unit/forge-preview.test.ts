// @ts-expect-error Node built-in types are outside the project's browser type configuration.
import { Buffer } from "node:buffer";
// @ts-expect-error Node built-in types are outside the project's browser type configuration.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
// @ts-expect-error Node built-in types are outside the project's browser type configuration.
import { env } from "node:process";
// @ts-expect-error Node built-in types are outside the project's browser type configuration.
import { crc32, deflateSync } from "node:zlib";
import { expect, test } from "vitest";
import { ForgeScene } from "@app/game/forge-scene";
import type { PixelWorld } from "@domain/engine/world/pixel-world";
import { LAVA_CRUST_ID } from "@domain/game/lava";
import { decodeMaterialPng } from "@infra/browser/material-png";
import manifest from "../../assets/zones/zone3/zone.json";
import { loadMemoryZone, palette } from "./zone-helpers";

const HAMMER = { x: 1104, y: 172, width: 360, height: 236 };
const LEVER = { x: 2180, y: 286, width: 76, height: 66 };
const GAP = 4;

function pngChunk(name: string, data: Uint8Array): Uint8Array {
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(name, 4, "ascii");
  chunk.set(data, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + data.length)), 8 + data.length);
  return chunk;
}

function materialPreview(world: PixelWorld): Uint8Array {
  const width = HAMMER.width + GAP + LEVER.width;
  const height = HAMMER.height;
  const stride = width + 1;
  const scanlines = new Uint8Array(stride * height);
  for (const [crop, offsetX, offsetY] of [
    [HAMMER, 0, 0], [LEVER, HAMMER.width + GAP, Math.floor((height - LEVER.height) / 2)],
  ] as const) {
    for (let y = 0; y < crop.height; y++) {
      const start = (crop.y + y) * world.width + crop.x;
      scanlines.set(world.pixels.subarray(start, start + crop.width), (offsetY + y) * stride + offsetX + 1);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 3;
  const colors = new Uint8Array(256 * 3);
  for (const { id, layout_color } of palette) colors.set(Buffer.from(layout_color.slice(1), "hex"), id * 3);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"), pngChunk("IHDR", header), pngChunk("PLTE", colors),
    pngChunk("IDAT", deflateSync(scanlines)), pngChunk("IEND", new Uint8Array()),
  ]);
}

// Set FORGE_PREVIEW=1 to keep the material-only frames in .venv/task-36/.
test("renders two material-only views of the lava forge", async () => {
  const path = new URL("../../assets/zones/zone3/material.png", import.meta.url);
  const { width, height, pixels } = await decodeMaterialPng(new Uint8Array(readFileSync(path)).buffer);
  const zone = await loadMemoryZone(manifest, width, height, pixels);
  const forge = ForgeScene.create(zone)!;
  forge.stepTerrain(0, HAMMER.x);
  const first = materialPreview(zone.world);
  forge.stepTerrain(1.2, HAMMER.x);
  forge.sparks.burst(zone.definition.levers![0]);
  const second = materialPreview(zone.world);
  expect(palette.find(({ id }) => id === LAVA_CRUST_ID)?.emissive.strength).toBeGreaterThan(0);
  expect(Buffer.compare(first, second)).not.toBe(0);
  if (env.FORGE_PREVIEW === "1") {
    const directory = new URL("../../.venv/task-36/", import.meta.url);
    mkdirSync(directory, { recursive: true });
    writeFileSync(new URL("zone3-0s.png", directory), first);
    writeFileSync(new URL("zone3-1p2s.png", directory), second);
  }
});
