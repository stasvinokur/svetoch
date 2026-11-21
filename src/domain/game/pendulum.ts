import type { PixelWorld } from "@domain/engine/world/pixel-world";
import { ForgeRaster } from "./forge-raster";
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
  readonly pixels: ForgeRaster;
  readonly extent: number;
  angle = Infinity;

  constructor(readonly entity: Pendulum, world: PixelWorld) {
    // Expand both rectangles by one pixel on each side to bound their rasterized areas.
    const capacity = Math.ceil((2 * CHAIN_RADIUS + 2) * (entity.length + CHAIN_RADIUS + 2)
      + (2 * HEAD_WIDTH + 2) * (2 * END_HEIGHT + 2));
    this.pixels = new ForgeRaster(world, capacity);
    this.extent = Math.ceil(entity.length * Math.sin(entity.amplitude * Math.PI / 180)) + HEAD_RADIUS + 1;
  }

  paint(world: PixelWorld, materials: readonly ZoneMaterial[], iron: number, lava: number, hot: number,
        angle: number): void {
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
        const end = side > HEAD_WIDTH - END_WIDTH;
        const hammer = side <= HEAD_WIDTH && fromHead <= (end ? END_HEIGHT : HEAD_HEIGHT);
        if (!chain && !hammer) continue;
        const offset = py * world.width + px;
        const id = world.pixels[offset];
        if (id === iron || id === lava || id === hot || materials[id].solid) continue;
        const rim = hammer && (end || fromHead > HEAD_HEIGHT - 4);
        this.pixels.paint(px, py, rim && hot >= 0 ? hot : iron);
      }
    }
  }
}

export class Pendulums {
  private readonly rasters: readonly PendulumRaster[];

  constructor(
    entities: readonly Pendulum[], private readonly world: PixelWorld, private readonly materials: readonly ZoneMaterial[],
    private readonly iron: number, private readonly lava: number, private readonly hot = -1,
  ) {
    this.rasters = entities.map((entity) => new PendulumRaster(entity, world));
  }

  reset(): void {
    // Restore in reverse draw order.
    for (let i = this.rasters.length - 1; i >= 0; i--) {
      const raster = this.rasters[i];
      raster.pixels.restore();
      raster.angle = Infinity;
    }
  }

  step(time: number, left: number, right: number): void {
    if (this.iron < 0) return;
    let changed = false;
    for (let i = 0; i < this.rasters.length; i++) {
      const raster = this.rasters[i];
      if (raster.angle !== this.visibleAngle(raster, time, left, right)) changed = true;
    }
    if (!changed) return;
    this.reset();
    for (let i = 0; i < this.rasters.length; i++) {
      const raster = this.rasters[i];
      const angle = this.visibleAngle(raster, time, left, right);
      raster.angle = angle;
      if (Number.isFinite(angle)) raster.paint(this.world, this.materials, this.iron, this.lava, this.hot, angle);
    }
  }

  hasHotPixel(offset: number): boolean {
    for (let i = 0; i < this.rasters.length; i++) {
      if (this.rasters[i].pixels.has(offset, this.hot)) return true;
    }
    return false;
  }

  private visibleAngle(raster: PendulumRaster, time: number, left: number, right: number): number {
    const { entity, extent } = raster;
    if (entity.x + extent < left || entity.x - extent >= right) return Infinity;
    return Math.round(pendulumAngle(entity, time) * entity.length) / entity.length;
  }
}
