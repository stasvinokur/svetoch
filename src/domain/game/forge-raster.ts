import type { PixelWorld } from "@domain/engine/world/pixel-world";

/** Temporary world pixels, recorded once each in row order. */
export class ForgeRaster {
  private readonly offsets: Uint32Array;
  private readonly background: Uint8Array;
  private readonly paintIds: Uint8Array;
  private count = 0;

  constructor(capacity: number) {
    this.offsets = new Uint32Array(capacity);
    this.background = new Uint8Array(capacity);
    this.paintIds = new Uint8Array(capacity);
  }

  paint(world: PixelWorld, x: number, y: number, id: number): void {
    const offset = y * world.width + x;
    const slot = this.count++;
    this.offsets[slot] = offset;
    this.background[slot] = world.pixels[offset];
    this.paintIds[slot] = id;
    world.fillRect(x, y, 1, 1, id);
  }

  restore(world: PixelWorld): void {
    while (this.count > 0) {
      const i = --this.count;
      const offset = this.offsets[i];
      if (world.pixels[offset] === this.paintIds[i]) {
        world.fillRect(offset % world.width, Math.floor(offset / world.width), 1, 1, this.background[i]);
      }
    }
  }

  has(offset: number, id: number): boolean {
    let left = 0, right = this.count;
    while (left < right) {
      const i = (left + right) >>> 1;
      if (this.offsets[i] === offset) return this.paintIds[i] === id;
      if (this.offsets[i] < offset) left = i + 1;
      else right = i;
    }
    return false;
  }
}
