import type { PixelWorld } from "@domain/engine/world/pixel-world";
import type { ZoneMaterial, ZonePoint } from "./zone";

const CHAIN_RADIUS = 4;
const HEAD_WIDTH = 20;
const HEAD_HEIGHT = 9;
const END_WIDTH = 5;
const END_HEIGHT = 12;
const HEAD_RADIUS = Math.ceil(Math.hypot(HEAD_WIDTH, END_HEIGHT));

export interface Pendulum extends ZonePoint {
  readonly length: number;
  readonly amplitude: number;
  readonly period: number;
}

export function pendulumAngle(pendulum: Pendulum, time: number): number {
  return pendulum.amplitude * Math.PI / 180 * Math.sin(2 * Math.PI * time / pendulum.period);
}

/** Saves the actual background under the chain and hammer, including non-solid materials. */
class PendulumRaster {
  private readonly offsets: Uint32Array;
  private readonly background: Uint8Array;
  readonly extent: number;
  private count = 0;
  angle = Infinity;

  constructor(readonly entity: Pendulum) {
    // Expand both rectangles by one pixel on each side to bound their rasterized areas.
    const capacity = Math.ceil((2 * CHAIN_RADIUS + 2) * (entity.length + CHAIN_RADIUS + 2)
      + (2 * HEAD_WIDTH + 2) * (2 * END_HEIGHT + 2));
    this.offsets = new Uint32Array(capacity);
    this.background = new Uint8Array(capacity);
    this.extent = Math.ceil(entity.length * Math.sin(entity.amplitude * Math.PI / 180)) + HEAD_RADIUS + 1;
  }

  restore(world: PixelWorld, iron: number): void {
    while (this.count > 0) {
      const i = --this.count;
      const offset = this.offsets[i];
      if (world.pixels[offset] === iron) {
        world.fillRect(offset % world.width, Math.floor(offset / world.width), 1, 1, this.background[i]);
      }
    }
  }

  paint(world: PixelWorld, materials: readonly ZoneMaterial[], iron: number, lava: number, angle: number): void {
    const { x, y, length } = this.entity;
    const sin = Math.sin(angle), cos = Math.cos(angle);
    const headX = x + sin * length, headY = y + cos * length;
    const left = Math.max(0, Math.floor(Math.min(x - CHAIN_RADIUS, headX - HEAD_RADIUS)));
    const right = Math.min(world.width, Math.ceil(Math.max(x + CHAIN_RADIUS, headX + HEAD_RADIUS)));
    const top = Math.max(0, Math.floor(Math.min(y - CHAIN_RADIUS, headY - HEAD_RADIUS)));
    const bottom = Math.min(world.height, Math.ceil(headY + HEAD_RADIUS));
    this.angle = angle;
    for (let py = top; py < bottom; py++) {
      const dy = py + 0.5 - y;
      for (let px = left; px < right; px++) {
        const dx = px + 0.5 - x;
        const side = Math.abs(dx * cos - dy * sin);
        const along = dx * sin + dy * cos;
        const fromHead = Math.abs(along - length);
        const chain = along >= -CHAIN_RADIUS && along <= length
          && side <= ((along + CHAIN_RADIUS) % 10 < 6 ? CHAIN_RADIUS : 2);
        const hammer = side <= HEAD_WIDTH && fromHead <= (side > HEAD_WIDTH - END_WIDTH ? END_HEIGHT : HEAD_HEIGHT);
        if (!chain && !hammer) continue;
        const offset = py * world.width + px;
        const id = world.pixels[offset];
        if (id === iron || id === lava || materials[id].solid) continue;
        this.offsets[this.count] = offset;
        this.background[this.count++] = id;
        world.fillRect(px, py, 1, 1, iron);
      }
    }
  }
}

export class Pendulums {
  private readonly rasters: readonly PendulumRaster[];

  constructor(
    entities: readonly Pendulum[], private readonly world: PixelWorld, private readonly materials: readonly ZoneMaterial[],
    private readonly iron: number, private readonly lava: number,
  ) {
    this.rasters = entities.map((entity) => new PendulumRaster(entity));
  }

  step(time: number, left: number, right: number): void {
    let changed = false;
    for (let i = 0; i < this.rasters.length; i++) {
      const raster = this.rasters[i];
      if (raster.angle !== this.visibleAngle(raster, time, left, right)) changed = true;
    }
    if (!changed) return;
    // Restore in reverse draw order so overlapping hammers keep their original background.
    for (let i = this.rasters.length - 1; i >= 0; i--) this.rasters[i].restore(this.world, this.iron);
    for (let i = 0; i < this.rasters.length; i++) {
      const raster = this.rasters[i];
      const angle = this.visibleAngle(raster, time, left, right);
      raster.angle = angle;
      if (Number.isFinite(angle)) raster.paint(this.world, this.materials, this.iron, this.lava, angle);
    }
  }

  private visibleAngle(raster: PendulumRaster, time: number, left: number, right: number): number {
    const { entity, extent } = raster;
    if (entity.x + extent < left || entity.x - extent >= right) return Infinity;
    return Math.round(pendulumAngle(entity, time) * entity.length) / entity.length;
  }
}
