import palette from "../../content/materials.json";
import config from "../../content/player.json";
import { LoadZone } from "@app/game/load-zone";
import type { ZoneAssetLoader, ZoneAssets } from "@app/ports/zone-assets";
import { PixelWorld } from "@domain/engine/world/pixel-world";
import { Terrain } from "@domain/game/terrain";
import type { ZoneDefinition, ZoneMaterial } from "@domain/game/zone";

export { config, palette };

export class MemoryZoneAssets implements ZoneAssetLoader {
  constructor(private readonly assets: ZoneAssets) {}
  async load(): Promise<ZoneAssets> { return this.assets; }
}

export function loadMemoryZone(manifest: unknown, width: number, height: number, pixels: Uint8Array) {
  return new LoadZone(new MemoryZoneAssets({ manifest, width, height, pixels }), palette).execute();
}

export function terrainFixture() {
  const world = new PixelWorld(240, 120);
  const black = { r: 0, g: 0, b: 0 };
  const air: ZoneMaterial = { solid: false, emissive: black, albedo: black, occluder: false, bounce: 0 };
  const stone: ZoneMaterial = { ...air, solid: true, occluder: true };
  return { world, terrain: new Terrain(world, [air, stone, air]), water: 2 };
}

export function zoneFixture(): ZoneDefinition {
  return {
    id: "test", title: "Карта", width: 240, height: 120,
    spawn: { x: 20, y: 80 }, exit: { x: 200, y: 80 },
    checkpoints: [{ x: 80, y: 80 }], lights: [], crystals: [], pools: [], fireflies: [], hints: [],
  };
}
