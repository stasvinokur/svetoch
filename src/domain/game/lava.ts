import type { PixelWorld } from "@domain/engine/world/pixel-world";
import type { ZoneRect } from "./zone";

export const LAVA_WAVE_HEIGHT = 4;

export function lavaSurfaceOffset(x: number, time: number): number {
  return Math.round(2.5 * Math.sin(x * 0.076 - time * 3.2)
    + 1.5 * Math.sin(x * 0.139 + time * 2.1));
}

export class LavaSurface {
  private readonly offsets: Int8Array;
  private readonly left: number;
  private readonly top: number;
  private readonly bottom: number;

  constructor(pool: ZoneRect, private readonly material: number) {
    this.left = Math.ceil(pool.x);
    this.top = Math.ceil(pool.y);
    this.bottom = Math.floor(pool.y + pool.height);
    this.offsets = new Int8Array(Math.max(0, Math.floor(pool.x + pool.width) - this.left));
  }

  step(world: PixelWorld, time: number, from: number, to: number): void {
    const end = Math.min(this.left + this.offsets.length, to);
    for (let x = Math.max(this.left, Math.floor(from)); x < end; x++) {
      const index = x - this.left;
      const old = this.top + this.offsets[index];
      // Keep at least one pixel of lava above the bottom of a shallow pool.
      const surface = Math.max(0, Math.min(this.bottom - 1, this.top + lavaSurfaceOffset(x, time)));
      if (old === surface) continue;
      for (let y = Math.min(old, surface); y < Math.max(old, surface); y++) {
        const id = world.pixels[y * world.width + x];
        if (y < surface ? id === this.material : id === 0) {
          world.fillRect(x, y, 1, 1, y < surface ? 0 : this.material);
        }
      }
      this.offsets[index] = surface - this.top;
    }
  }
}
