import type { PixelWorld } from "@domain/engine/world/pixel-world";
import type { Player } from "./player";
import type { ZoneRect } from "./zone";

export const LAVA_CRUST_ID = 8;
export const LAVA_WAVE_HEIGHT = 4;
export const LAVA_TEXTURE_DEPTH = 12;
const CRUST_DRIFT = 10;

export function lavaSurfaceOffset(x: number, time: number): number {
  return Math.round(2.5 * Math.sin(x * 0.076 - time * 3.2)
    + 1.5 * Math.sin(x * 0.139 + time * 2.1));
}

function relief(column: number): number {
  const mixed = Math.imul(column ^ (column >>> 16), 0x45d9f3b);
  return Math.imul(mixed ^ (mixed >>> 16), 0x45d9f3b) >>> 28;
}

/** Depth is measured from the original waterline, so plates don't bob with individual columns. */
export function lavaHasCrust(x: number, depth: number, time: number): boolean {
  const moving = depth < LAVA_TEXTURE_DEPTH;
  const u = x - (moving ? Math.floor(time * CRUST_DRIFT) : 0);
  const column = u >> 4;
  const weight = u & 15;
  const bend = (relief(column) * (16 - weight) + relief(column + 1) * weight) >> 5;
  const layers = depth + bend;
  const row = Math.floor(layers / 7);
  const seam = layers - row * 7;
  const across = u + row * 19 + depth * 2;
  const plate = across >> 5;
  const stagger = relief(plate ^ Math.imul(row, 109)) >> 1;
  const edge = (across & 31) - stagger;
  if (!moving) return seam !== 0 || edge < 2 || edge >= (depth < 20 ? 19 : 8);
  const margin = depth < 3 ? 2 : 1;
  return seam >= margin && edge >= 0 && edge < 28;
}

export function touchesForgeLava(
  player: Player, world: PixelWorld, lava: number, crust: number, isHotMetal: (offset: number) => boolean,
  x = player.x, feet = player.y,
): boolean {
  const left = Math.max(0, Math.floor(x - player.halfWidth));
  const right = Math.min(world.width, Math.ceil(x + player.halfWidth));
  const top = Math.max(0, Math.floor(feet - player.height));
  const bottom = Math.min(world.height, Math.ceil(feet + 0.05));
  for (let py = top; py < bottom; py++) {
    for (let px = left; px < right; px++) {
      const offset = py * world.width + px;
      const id = world.pixels[offset];
      if (id === lava || id === crust && !isHotMetal(offset)) return true;
    }
  }
  return false;
}

export class LavaSurface {
  private readonly offsets: Int8Array;
  private readonly drifts: Float64Array;
  private readonly left: number;
  private readonly top: number;
  private readonly bottom: number;

  constructor(pool: ZoneRect, private readonly material: number, private readonly crust = -1) {
    this.left = Math.ceil(pool.x);
    this.top = Math.ceil(pool.y);
    this.bottom = Math.floor(pool.y + pool.height);
    this.offsets = new Int8Array(Math.max(0, Math.floor(pool.x + pool.width) - this.left));
    this.drifts = new Float64Array(this.offsets.length).fill(NaN);
  }

  seedDepth(world: PixelWorld): void {
    if (this.crust < 0) return;
    for (let y = this.top + LAVA_TEXTURE_DEPTH; y < this.bottom; y++) {
      for (let x = this.left; x < this.left + this.offsets.length; x++) {
        if (world.pixels[y * world.width + x] === this.material && lavaHasCrust(x, y - this.top, 0)) {
          world.fillRect(x, y, 1, 1, this.crust);
        }
      }
    }
  }

  reset(world: PixelWorld): void {
    this.offsets.fill(0);
    this.drifts.fill(NaN);
    this.seedDepth(world);
  }

  step(world: PixelWorld, time: number, from: number, to: number): void {
    const end = Math.min(this.left + this.offsets.length, to);
    const textureBottom = Math.min(this.bottom, this.top + LAVA_TEXTURE_DEPTH);
    const drift = Math.floor(time * CRUST_DRIFT);
    for (let x = Math.max(this.left, Math.floor(from)); x < end; x++) {
      const index = x - this.left;
      const old = this.top + this.offsets[index];
      // Keep at least one pixel of lava above the bottom of a shallow pool.
      const surface = Math.max(0, Math.min(this.bottom - 1, this.top + lavaSurfaceOffset(x, time)));
      if (old !== surface) {
        for (let y = old; y < surface; y++) {
          const id = world.pixels[y * world.width + x];
          if (id === this.material || id === this.crust) world.fillRect(x, y, 1, 1, 0);
        }
        this.offsets[index] = surface - this.top;
      }
      if (this.crust < 0) {
        for (let y = surface; y < old; y++) {
          if (world.pixels[y * world.width + x] === 0) world.fillRect(x, y, 1, 1, this.material);
        }
        continue;
      }
      // Between drift steps only newly covered pixels need the pattern.
      const endY = this.drifts[index] === drift ? Math.min(old, textureBottom) : textureBottom;
      this.drifts[index] = drift;
      for (let y = surface; y < endY; y++) {
        const id = world.pixels[y * world.width + x];
        if (id !== this.material && id !== this.crust && !(y < old && id === 0)) continue;
        const next = lavaHasCrust(x, y - this.top, time) ? this.crust : this.material;
        if (id !== next) world.fillRect(x, y, 1, 1, next);
      }
    }
  }
}
