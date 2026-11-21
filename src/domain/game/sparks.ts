import type { Terrain } from "./terrain";
import type { ZonePoint } from "./zone";

export const SPARK_LIMIT = 48;
export const SPARK_RADIUS = 3;
const GRAVITY = 182;
const BOUNCE = 0.45;

/** Fixed slots, filled only by a lever strike and updated on the fixed simulation step. */
export class Sparks {
  readonly x = new Float32Array(SPARK_LIMIT);
  readonly y = new Float32Array(SPARK_LIMIT);
  readonly vx = new Float32Array(SPARK_LIMIT);
  readonly vy = new Float32Array(SPARK_LIMIT);
  readonly remaining = new Float32Array(SPARK_LIMIT);
  count = 0;

  constructor(private readonly terrain: Terrain, private readonly onBurst?: (origin: ZonePoint) => void) {}

  burst(origin: ZonePoint): boolean {
    if (this.count === SPARK_LIMIT) return false;
    for (let i = 0; i < SPARK_LIMIT; i++) {
      if (this.remaining[i] > 0) continue;
      this.x[i] = origin.x;
      this.y[i] = origin.y - 3;
      this.vx[i] = ((i * 17) % SPARK_LIMIT - (SPARK_LIMIT - 1) / 2) * 3.4;
      this.vy[i] = -44 - ((i * 19) % SPARK_LIMIT) * 1.45;
      this.remaining[i] = 1.15 + (i % 11) * 0.075;
      this.count++;
    }
    this.onBurst?.(origin);
    return true;
  }

  clear(): void {
    this.remaining.fill(0);
    this.count = 0;
  }

  step(dt: number): void {
    if (this.count === 0) return;
    for (let i = 0; i < SPARK_LIMIT; i++) {
      const life = this.remaining[i];
      if (life <= 0) continue;
      this.remaining[i] = Math.max(0, life - dt);
      if (this.remaining[i] === 0) {
        this.count--;
        continue;
      }
      this.vy[i] += GRAVITY * dt;
      const steps = Math.max(1, Math.ceil(Math.max(Math.abs(this.vx[i]), Math.abs(this.vy[i])) * dt));
      const substep = dt / steps;
      for (let j = 0; j < steps; j++) {
        const x = this.x[i] + this.vx[i] * substep;
        if (this.blocked(x, this.y[i])) this.vx[i] *= -BOUNCE;
        else this.x[i] = x;
        const y = this.y[i] + this.vy[i] * substep;
        if (this.blocked(this.x[i], y)) {
          this.vy[i] *= -BOUNCE;
          this.vx[i] *= 0.82;
        } else {
          this.y[i] = y;
        }
      }
    }
  }

  private blocked(x: number, y: number): boolean {
    return this.terrain.blocked(x - SPARK_RADIUS, y - SPARK_RADIUS, x + SPARK_RADIUS, y + SPARK_RADIUS);
  }
}
