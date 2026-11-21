import type { PixelWorld } from "@domain/engine/world/pixel-world";

/** Background materials saved beneath one moving object. */
export class ForgeRaster {
  private readonly layer: number;
  private readonly offsets: Uint32Array;
  private readonly background: Uint8Array;
  private count = 0;

  constructor(private readonly world: PixelWorld, capacity: number) {
    this.layer = world.createTemporaryLayer();
    this.offsets = new Uint32Array(capacity);
    this.background = new Uint8Array(capacity);
  }

  paint(x: number, y: number, id: number): void {
    const { world } = this;
    const offset = y * world.width + x;
    const slot = this.count++;
    this.offsets[slot] = offset;
    this.background[slot] = world.pixels[offset];
    world.paintTemporary(x, y, id, this.layer);
  }

  restore(): void {
    const { world } = this;
    while (this.count > 0) {
      const i = --this.count;
      const offset = this.offsets[i];
      if (world.ownsTemporary(offset, this.layer)) {
        world.fillRect(offset % world.width, Math.floor(offset / world.width), 1, 1, this.background[i]);
      }
    }
  }

  has(offset: number, id: number): boolean {
    return this.world.ownsTemporary(offset, this.layer) && this.world.pixels[offset] === id;
  }
}
