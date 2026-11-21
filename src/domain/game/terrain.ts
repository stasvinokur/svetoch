import type { PixelWorld } from "@domain/engine/world/pixel-world";
import type { ZoneMaterial } from "./zone";

export class Terrain {
  private readonly solid = new Uint8Array(256);

  constructor(readonly world: PixelWorld, materials: readonly ZoneMaterial[]) {
    for (let i = 0; i < materials.length; i++) this.solid[i] = Number(materials[i].solid);
  }

  blocked(left: number, top: number, right: number, bottom: number): boolean {
    const { width, height, pixels } = this.world;
    if (left < 0 || right > width || top < 0) return true;
    const endX = Math.ceil(right);
    const endY = Math.min(height, Math.ceil(bottom));
    for (let y = Math.floor(top); y < endY; y++) {
      for (let x = Math.floor(left); x < endX; x++) {
        if (this.solid[pixels[y * width + x]]) return true;
      }
    }
    return false;
  }

  contains(left: number, top: number, right: number, bottom: number, material: number): boolean {
    const { width, height, pixels } = this.world;
    const startX = Math.max(0, Math.floor(left));
    const endX = Math.min(width, Math.ceil(right));
    const endY = Math.min(height, Math.ceil(bottom));
    for (let y = Math.max(0, Math.floor(top)); y < endY; y++) {
      for (let x = startX; x < endX; x++) {
        if (pixels[y * width + x] === material) return true;
      }
    }
    return false;
  }
}
