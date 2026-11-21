import { hsv, linearToSrgb, type LinearColor } from "@domain/engine/lighting/color";
import type { Terrain } from "./terrain";

export const FLARE_LIMIT = 8;
export const FLARE_LIGHT_RADIUS = 7;
export const FLARE_LIFETIME = 18;
export const FLARE_EVICTION_SECONDS = 0.23;
export const FLARE_COLORS = [hsv(27, 0.87, 1), hsv(186, 0.91, 1), hsv(354, 0.9, 1), hsv(271, 0.74, 1)];
export const FLARE_SPRITE_RGB = [0xff9b3e, 0x3df3ff, 0xff455c, 0xb276ff];

const BODY_RADIUS = 3;
const SPEED = 142;
const GRAVITY = 185;
const SCRIPT_COLOR = 255;

export function selectFlareColor(current: number, pressed: number, wheel: number): number {
  return ((pressed >= 0 ? pressed : current) + wheel % 4 + 4) % 4;
}

export class Flares {
  readonly x = new Float32Array(FLARE_LIMIT);
  readonly y = new Float32Array(FLARE_LIMIT);
  readonly vx = new Float32Array(FLARE_LIMIT);
  readonly vy = new Float32Array(FLARE_LIMIT);
  readonly color = new Uint8Array(FLARE_LIMIT);
  readonly lightColor = new Array<LinearColor>(FLARE_LIMIT);
  readonly spriteRgb = new Uint32Array(FLARE_LIMIT);
  readonly power = new Float32Array(FLARE_LIMIT);
  private readonly age = new Float32Array(FLARE_LIMIT);
  private readonly serial = new Float64Array(FLARE_LIMIT);
  private readonly eviction = new Float32Array(FLARE_LIMIT);
  private readonly evictionPower = new Float32Array(FLARE_LIMIT);
  private readonly settled = new Uint8Array(FLARE_LIMIT);
  private readonly pendingX = new Float32Array(FLARE_LIMIT);
  private readonly pendingY = new Float32Array(FLARE_LIMIT);
  private readonly pendingVx = new Float32Array(FLARE_LIMIT);
  private readonly pendingVy = new Float32Array(FLARE_LIMIT);
  private readonly pendingColor = new Array<number | LinearColor>(FLARE_LIMIT);
  private pendingHead = 0;
  private pendingCount = 0;
  private sequence = 0;
  count = 0;

  constructor(private readonly terrain: Terrain) {}

  clear(): void {
    this.serial.fill(0);
    this.power.fill(0);
    this.eviction.fill(0);
    this.pendingHead = this.pendingCount = this.sequence = this.count = 0;
  }

  throwFrom(x: number, y: number, dx: number, dy: number, color: number | LinearColor): boolean {
    const length = Math.hypot(dx, dy);
    if (length === 0) return false;
    for (let i = 0; i < FLARE_LIMIT; i++) {
      if (this.serial[i] === 0) {
        this.ignite(i, x, y, dx * SPEED / length, dy * SPEED / length, color);
        if (this.pendingCount > 0) this.updateEvictions();
        return true;
      }
    }
    const index = (this.pendingHead + Math.min(this.pendingCount, FLARE_LIMIT - 1)) % FLARE_LIMIT;
    this.pendingX[index] = x;
    this.pendingY[index] = y;
    this.pendingVx[index] = dx * SPEED / length;
    this.pendingVy[index] = dy * SPEED / length;
    this.pendingColor[index] = color;
    this.pendingCount = Math.min(FLARE_LIMIT, this.pendingCount + 1);
    this.updateEvictions();
    return true;
  }

  private ignite(i: number, x: number, y: number, vx: number, vy: number, color: number | LinearColor): void {
    this.x[i] = x;
    this.y[i] = y;
    this.vx[i] = vx;
    this.vy[i] = vy;
    if (typeof color === "number") {
      this.color[i] = color;
      this.lightColor[i] = FLARE_COLORS[color];
      this.spriteRgb[i] = FLARE_SPRITE_RGB[color];
    } else {
      this.color[i] = SCRIPT_COLOR;
      this.lightColor[i] = color;
      this.spriteRgb[i] = (Math.round(linearToSrgb(color.r) * 255) << 16)
        | (Math.round(linearToSrgb(color.g) * 255) << 8) | Math.round(linearToSrgb(color.b) * 255);
    }
    this.power[i] = 1;
    this.age[i] = this.eviction[i] = this.settled[i] = 0;
    this.serial[i] = ++this.sequence;
    this.count++;
  }

  clearScripted(): void {
    for (let i = 0; i < FLARE_LIMIT; i++) {
      if (this.serial[i] !== 0 && this.color[i] === SCRIPT_COLOR) {
        this.serial[i] = this.power[i] = this.eviction[i] = 0;
        this.count--;
      }
    }
    let kept = 0;
    for (let i = 0; i < this.pendingCount; i++) {
      const index = (this.pendingHead + i) % FLARE_LIMIT;
      if (typeof this.pendingColor[index] !== "number") continue;
      const target = (this.pendingHead + kept++) % FLARE_LIMIT;
      this.pendingX[target] = this.pendingX[index];
      this.pendingY[target] = this.pendingY[index];
      this.pendingVx[target] = this.pendingVx[index];
      this.pendingVy[target] = this.pendingVy[index];
      this.pendingColor[target] = this.pendingColor[index];
    }
    this.pendingCount = kept;
    this.updateEvictions();
  }

  private updateEvictions(): void {
    const needed = this.pendingCount - (FLARE_LIMIT - this.count);
    if (needed <= 0) {
      this.eviction.fill(0);
      return;
    }

    // Keep the timers on the oldest flares, accounting for slots already free.
    for (let i = 0; i < FLARE_LIMIT; i++) {
      const serial = this.serial[i];
      if (serial === 0) continue;
      let older = 0;
      for (let j = 0; j < FLARE_LIMIT; j++) {
        if (this.serial[j] > 0 && this.serial[j] < serial) older++;
      }
      if (older >= needed) {
        this.eviction[i] = 0;
      } else if (this.eviction[i] === 0) {
        this.eviction[i] = FLARE_EVICTION_SECONDS;
        this.evictionPower[i] = this.power[i];
      }
    }
  }

  step(dt: number): void {
    for (let i = 0; i < FLARE_LIMIT; i++) {
      if (!this.serial[i]) continue;
      this.age[i] += dt;
      const fade = Math.max(0, Math.min(1, (FLARE_LIFETIME - this.age[i]) / 3));
      this.power[i] = fade * fade * (3 - 2 * fade);
      if (this.eviction[i] > 0) {
        this.eviction[i] = Math.max(0, this.eviction[i] - dt);
        this.power[i] = Math.min(this.power[i], this.evictionPower[i] * this.eviction[i] / FLARE_EVICTION_SECONDS);
      }
      const x = this.x[i], y = this.y[i];
      if (!this.power[i] || y - BODY_RADIUS >= this.terrain.world.height
          || (this.settled[i] && this.blocked(x, y))) {
        this.serial[i] = this.power[i] = this.eviction[i] = 0;
        this.count--;
      } else if (!this.settled[i] || !this.blocked(x, y + 1)) {
        this.settled[i] = 0;
        this.move(i, dt);
      }
    }
    const pending = this.pendingCount;
    for (let i = 0; i < FLARE_LIMIT && this.pendingCount > 0; i++) {
      if (this.serial[i] !== 0) continue;
      const p = this.pendingHead;
      this.ignite(i, this.pendingX[p], this.pendingY[p], this.pendingVx[p], this.pendingVy[p], this.pendingColor[p]);
      this.pendingHead = (p + 1) % FLARE_LIMIT;
      this.pendingCount--;
    }
    if (this.pendingCount < pending) this.updateEvictions();
  }

  private blocked(x: number, y: number): boolean {
    return this.terrain.blocked(x - BODY_RADIUS, y - BODY_RADIUS, x + BODY_RADIUS, y + BODY_RADIUS);
  }

  private move(i: number, dt: number): void {
    const vy = this.vy[i] + GRAVITY * dt;
    this.vy[i] = vy;
    const steps = Math.max(1, Math.ceil(Math.max(Math.abs(this.vx[i]), Math.abs(vy)) * dt));
    const substep = dt / steps;
    for (let j = 0; j < steps; j++) {
      const x = this.x[i] + this.vx[i] * substep;
      const y = this.y[i] + this.vy[i] * substep;
      if (this.blocked(x, this.y[i])) this.vx[i] *= -0.54;
      else this.x[i] = x;
      if (!this.blocked(this.x[i], y)) {
        this.y[i] = y;
        continue;
      }
      this.vx[i] *= 0.67;
      if (this.vy[i] >= 0 && this.vy[i] < 13) {
        this.vy[i] = 0;
        if (Math.abs(this.vx[i]) < 5) {
          this.vx[i] = 0;
          this.settled[i] = 1;
          return;
        }
      } else {
        this.vy[i] *= -0.47;
      }
    }
  }
}
