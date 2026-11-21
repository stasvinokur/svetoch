import type { PixelWorld } from "@domain/engine/world/pixel-world";
import { ForgeRaster } from "./forge-raster";
import type { ZoneMaterial, ZonePoint } from "./zone";

export const LEVER_ACTIVE_SECONDS = 1.5;
const MOTION = 10;
const KNOB_RADIUS = 5;
const PIVOT_Y = 17;
const STEM_LENGTH_SQUARED = MOTION * MOTION + PIVOT_Y * PIVOT_Y;

export class ForgeLever {
  private readonly pixels: ForgeRaster;
  private activeUntil = -Infinity;
  private active = false;

  constructor(
    readonly origin: ZonePoint, private readonly world: PixelWorld, private readonly materials: readonly ZoneMaterial[],
    private readonly iron: number, private readonly lava: number, private readonly hot: number,
  ) {
    this.pixels = new ForgeRaster(world, (2 * (MOTION + KNOB_RADIUS)) * (PIVOT_Y + 7));
    this.paint();
  }

  strike(time: number): void {
    this.activeUntil = time + LEVER_ACTIVE_SECONDS;
    this.setActive(true);
  }

  step(time: number): void {
    if (time >= this.activeUntil) this.setActive(false);
  }

  reset(): void {
    this.activeUntil = -Infinity;
    this.active = false;
    this.pixels.restore();
    this.paint();
  }

  hasHotPixel(offset: number): boolean {
    return this.pixels.has(offset, this.hot);
  }

  private setActive(active: boolean): void {
    if (active === this.active) return;
    this.active = active;
    this.pixels.restore();
    this.paint();
  }

  private paint(): void {
    if (this.iron < 0) return;
    const { world } = this;
    const pivotX = Math.round(this.origin.x);
    const knobY = Math.round(this.origin.y);
    const pivotY = knobY + PIVOT_Y;
    const dx = this.active ? MOTION : -MOTION;
    const left = Math.max(0, pivotX - MOTION - KNOB_RADIUS);
    const right = Math.min(world.width, pivotX + MOTION + KNOB_RADIUS);
    for (let y = Math.max(0, knobY - 4); y < Math.min(world.height, pivotY + 3); y++) {
      const ry = y + 0.5 - pivotY;
      for (let x = left; x < right; x++) {
        const rx = x + 0.5 - pivotX;
        const t = Math.max(0, Math.min(1, (rx * dx - ry * PIVOT_Y) / STEM_LENGTH_SQUARED));
        const ex = rx - t * dx;
        const ey = ry + t * PIVOT_Y;
        const knob = Math.abs(rx - dx) * 0.6 + Math.abs(ry + PIVOT_Y) <= 4;
        const lamp = this.active && this.hot >= 0 && Math.abs(rx - 8) + Math.abs(ry + 2) <= 3;
        if (!knob && !lamp && ex * ex + ey * ey > 2.5 * 2.5) continue;
        const id = world.pixels[y * world.width + x];
        if (id === this.iron || id === this.lava || id === this.hot || this.materials[id].solid) continue;
        this.pixels.paint(x, y, lamp ? this.hot : this.iron);
      }
    }
  }
}
